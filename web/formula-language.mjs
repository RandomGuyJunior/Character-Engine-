/**
 * Compile readable character formulas into the Engine's declarative Expr AST.
 *
 * This module parses formulas but never executes arbitrary JavaScript.
 * The grammar, token limits and precedence are independent of the UI.
 */
const functions = Object.freeze({
  min: 'min',
  max: 'max',
  floor: 'floor',
  ceil: 'ceil',
  abs: 'abs',
  if: 'if',
  coalesce: 'coalesce',
  concat: 'concat'
});

// [Engine operator, precedence]. Higher precedence binds more tightly.
const binary = Object.freeze({
  '+': ['add', 5],
  '-': ['sub', 5],
  '*': ['mul', 6],
  '/': ['div', 6],
  '<': ['lt', 4],
  '<=': ['lte', 4],
  '>': ['gt', 4],
  '>=': ['gte', 4],
  '==': ['eq', 3],
  '!=': ['ne', 3],
  '&&': ['and', 2],
  '||': ['or', 1]
});

const ident = /^[A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)*$/;
const REFERENCE_QUOTED = /^`([^`]{1,100})`(?:\.([A-Za-z_][A-Za-z_0-9]*))?$/;
const FORMULA_TOKENIZER =
  /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)*)|(`[^`]+`(?:\.[A-Za-z_][A-Za-z_0-9]*)?)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(==|!=|<=|>=|&&|\|\||[()+*\/!,<>-]))/gy;

/**
 * Resolve a human-readable property name or an explicit stable property ID.
 * Stable IDs take precedence even when a display name happens to match.
 */
export function resolveFormulaReference(reference, engine) {
  const quoted = REFERENCE_QUOTED.exec(reference);

  if (!quoted && !ident.test(reference)) {
    throw Error('Invalid property reference: ' + reference);
  }

  const dot = reference.indexOf('.');
  const name = quoted ? quoted[1] : dot < 0 ? reference : reference.slice(0, dot);
  const field = quoted ? (quoted[2] ?? 'value') : dot < 0 ? 'value' : reference.slice(dot + 1);

  // Some lightweight test adapters expose propertyIds(), not hasProperty().
  const hasId =
    typeof engine.hasProperty === 'function'
      ? engine.hasProperty(name)
      : engine.propertyIds().includes(name);

  if (hasId && Object.hasOwn(engine.require(name).fields, field)) {
    return name + '.' + field;
  }

  const candidates = [];
  for (const id of engine.propertyIds()) {
    const title = engine.getPropertyName(id);
    if (
      title?.toLowerCase() === name.toLowerCase() &&
      Object.hasOwn(engine.require(id).fields, field)
    ) {
      candidates.push(id + '.' + field);
    }
  }

  const paths = [...new Set(candidates)];
  if (!paths.length) {
    throw Error('Unknown property or subvalue: ' + reference);
  }
  if (paths.length > 1) {
    throw Error('Ambiguous name "' + name + '". Use a unique property name or its ID.');
  }
  return paths[0];
}

/**
 * A bounded precedence-climbing parser. Tokenization and AST construction
 * are deliberately separate so authoring errors remain easy to diagnose.
 */
export function compileFormula(
  input,
  engine,
  { maxTokens = 256, maxDepth = 32, resolveReference } = {}
) {
  const source = String(input ?? '')
    .trim()
    .replace(/^=/, '')
    .trim();

  if (!source) {
    throw Error('Formula cannot be empty');
  }
  if (source.length > 2048) {
    throw Error('Formula is too long (max 2048 characters)');
  }

  const tokens = [];
  const tokenizer = FORMULA_TOKENIZER;
  let index = 0;

  while (index < source.length) {
    tokenizer.lastIndex = index;
    const match = tokenizer.exec(source);
    if (!match) {
      throw Error('Unexpected character at position ' + (index + 1));
    }

    index = tokenizer.lastIndex;
    tokens.push({
      kind: match[1]
        ? 'number'
        : match[2] || match[3]
          ? 'identifier'
          : match[4]
            ? 'string'
            : 'symbol',
      value: match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]
    });
    if (tokens.length > maxTokens) {
      throw Error('Formula has too many tokens');
    }
  }

  let position = 0;
  const peek = () => tokens[position]?.value;
  const take = () => tokens[position++];
  const expect = expected => {
    if (peek() !== expected) {
      throw Error('Expected "' + expected + '"');
    }
    take();
  };

  const parseExpression = (precedence = 0, depth = 0) => {
    if (depth > maxDepth) {
      throw Error('Formula nesting limit exceeded');
    }

    const token = take();
    if (!token) {
      throw Error('Unexpected end of formula');
    }

    let node;

    if (token.value === '(') {
      node = parseExpression(0, depth + 1);
      expect(')');
    } else if (token.value === '-' || token.value === '!') {
      node = {
        op: token.value === '-' ? 'neg' : 'not',
        args: [parseExpression(7, depth + 1)]
      };
    } else if (token.kind === 'number') {
      node = { const: Number(token.value) };
    } else if (token.kind === 'string') {
      const raw = token.value;
      node = {
        const:
          raw[0] === '"'
            ? JSON.parse(raw)
            : raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\')
      };
    } else if (token.kind === 'identifier') {
      if (token.value === 'true' || token.value === 'false' || token.value === 'null') {
        node = {
          const: token.value === 'null' ? null : token.value === 'true'
        };
      } else if (peek() === '(') {
        if (!Object.hasOwn(functions, token.value)) {
          throw Error('Unsupported function: ' + token.value);
        }

        take();
        const args = [];
        if (peek() !== ')') {
          do {
            args.push(parseExpression(0, depth + 1));
            if (peek() !== ',') {
              break;
            }
            take();
          } while (true);
        }
        expect(')');

        if (!args.length) {
          throw Error('Function ' + token.value + ' needs arguments');
        }
        if (['floor', 'ceil', 'abs'].includes(token.value) && args.length !== 1) {
          throw Error('Function ' + token.value + ' needs one argument');
        }
        if (token.value === 'if' && args.length !== 3) {
          throw Error('if() needs condition, true result, false result');
        }

        node = { op: functions[token.value], args };
      } else {
        node = {
          ref: resolveReference
            ? resolveReference(token.value)
            : resolveFormulaReference(token.value, engine)
        };
      }
    } else {
      throw Error('Unexpected token: ' + token.value);
    }

    while (Object.hasOwn(binary, peek()) && binary[peek()][1] >= precedence) {
      const [operator, nextPrecedence] = binary[take().value];
      node = {
        op: operator,
        args: [node, parseExpression(nextPrecedence + 1, depth + 1)]
      };
    }
    return node;
  };

  const expression = parseExpression();
  if (position !== tokens.length) {
    throw Error('Unexpected token: ' + peek());
  }
  return expression;
}

/** Choose a literal whenever the author supplied one in the requested type. */
export function parseAuthoredValue(input, type, engine) {
  const value = String(input ?? '').trim();

  if (
    type === 'number' &&
    !value.startsWith('=') &&
    value !== '' &&
    Number.isFinite(Number(value))
  ) {
    return { kind: 'literal', value: Number(value) };
  }
  if (type === 'boolean' && ['true', 'false'].includes(value)) {
    return { kind: 'literal', value: value === 'true' };
  }
  if (type === 'json' && !value.startsWith('=')) {
    return { kind: 'literal', value: JSON.parse(value) };
  }
  if (type === 'string' && !value.startsWith('=')) {
    return { kind: 'literal', value: input };
  }

  return { kind: 'formula', formula: compileFormula(value, engine) };
}
