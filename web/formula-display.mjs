/**
 * Read-only presentation of existing formula ASTs for human editing.
 *
 * The original AST remains authoritative until the author explicitly saves a
 * new expression. Stable IDs are shown when a display name is ambiguous.
 */
const binarySymbols = Object.freeze({
  add: '+',
  sub: '-',
  mul: '*',
  div: '/',
  eq: '==',
  ne: '!=',
  lt: '<',
  lte: '<=',
  gt: '>',
  gte: '>=',
  and: '&&',
  or: '||'
});

export function formatFormula(formula, engine, suggestionIndex) {
  if (!formula) {
    return '';
  }
  if ('const' in formula) {
    return JSON.stringify(formula.const);
  }

  if ('ref' in formula) {
    const separator = formula.ref.lastIndexOf('.');
    const propertyId = formula.ref.slice(0, separator);
    const field = formula.ref.slice(separator + 1);

    return engine.hasProperty(propertyId)
      ? suggestionIndex.formatReference(propertyId, field)
      : formula.ref;
  }

  const format = argument => formatFormula(argument, engine, suggestionIndex);
  if (formula.op in binarySymbols && formula.args?.length === 2) {
    return (
      '(' +
      format(formula.args[0]) +
      ' ' +
      binarySymbols[formula.op] +
      ' ' +
      format(formula.args[1]) +
      ')'
    );
  }
  if (formula.op === 'neg') {
    return '-(' + format(formula.args[0]) + ')';
  }
  if (formula.op === 'not') {
    return '!(' + format(formula.args[0]) + ')';
  }

  return formula.op + '(' + (formula.args ?? []).map(format).join(', ') + ')';
}
