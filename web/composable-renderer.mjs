/** Safe DOM renderer for composable character-sheet parts. Never injects HTML. */
import { interpolate, valueForLinkedPath, linkedProperties } from './sheet-features.mjs';
import { visibleParts, effectiveDetailMode, hexColor } from './composable-parts.mjs';
const node = (name, text, klass) => {
  const x = document.createElement(name);
  if (text !== undefined) {
    x.textContent = String(text);
  }
  if (klass) {
    x.className = klass;
  }
  return x;
};
const colors = (element, props) => {
  if (hexColor(props?.foreground)) {
    element.style.color = props.foreground;
  }
  if (hexColor(props?.background)) {
    element.style.backgroundColor = props.background;
  }
  if (props?.border) {
    const thickness =
      Number.isInteger(props.borderWidth) && props.borderWidth >= 0 && props.borderWidth <= 12
        ? props.borderWidth
        : 1;
    element.style.border = thickness + 'px solid ' + hexColor(props.borderColor, 'var(--border)');
  }
};
const markdown = (host, raw) => {
  const lines = String(raw ?? '').split('\n');
  for (const line of lines) {
    const bullet = /^\s*[-*] (.*)/.exec(line);
    const row = node('div', undefined, bullet ? 'rich-bullet' : 'rich-line');
    const value = bullet ? bullet[1] : line;
    if (bullet) {
      row.append(node('span', '• ', 'rich-bullet-mark'));
    }
    const regex = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
    let last = 0,
      match;
    while ((match = regex.exec(value)) !== null) {
      if (match.index > last) {
        row.append(document.createTextNode(value.slice(last, match.index)));
      }
      if (match[0].startsWith('**')) {
        row.append(node('strong', match[0].slice(2, -2)));
      } else {
        row.append(node('em', match[0].slice(1, -1)));
      }
      last = match.index + match[0].length;
    }
    if (last < value.length) {
      row.append(document.createTextNode(value.slice(last)));
    }
    host.append(row);
  }
};
export function renderPart(part, engine, linked, { onCommand, onOpenDetails, onLibraryAction } = {}) {
  const element = node('div', undefined, 'composed-part is-' + part.kind);
  const width = Math.max(1, Math.min(3, Number(part.span) || 3));
  const col = Number(part.column);
  element.style.gridColumn =
    Number.isInteger(col) && col >= 1 && col + width <= 4
      ? col + ' / span ' + width
      : 'span ' + width;
  colors(element, part);
  if (part.italic) {
    element.style.fontStyle = 'italic';
  }
  if (part.bold) {
    element.style.fontWeight = '700';
  }
  if (['left', 'center', 'right'].includes(part.align)) {
    element.style.textAlign = part.align;
  }
  const render = t => interpolate(t, engine, linked);
  if (part.title) {
    element.append(node('small', render(part.title), 'part-title'));
  }
  switch (part.kind) {
    case 'text': {
      const host = node('div', undefined, 'rich-content');
      markdown(host, render(part.text));
      element.append(host);
      break;
    }
    case 'icon':
      element.append(node('span', render(part.symbol || '✧')));
      break;
    case 'bar': {
      const current = valueForLinkedPath(part.current, engine, linked),
        maximum = valueForLinkedPath(part.maximum, engine, linked);
      const outer = node('div', undefined, 'meter'),
        fill = node('span', undefined, 'meter-fill');
      const percent =
        typeof current === 'number' && typeof maximum === 'number' && maximum > 0
          ? Math.max(0, Math.min(100, (100 * current) / maximum))
          : 0;
      fill.style.width = percent + '%';
      if (hexColor(part.barColor)) {
        fill.style.background = part.barColor;
      }
      if (hexColor(part.trackColor)) {
        outer.style.backgroundColor = part.trackColor;
      }
      if (
        Number.isFinite(Number(part.barHeight)) &&
        Number(part.barHeight) >= 8 &&
        Number(part.barHeight) <= 96
      ) {
        outer.style.height = Number(part.barHeight) + 'px';
      }
      const accessibilityLabel = String(current ?? '—') + ' / ' + String(maximum ?? '—');
      const showCurrent = part.barShowCurrent !== false;
      const showMaximum = part.barShowMaximum !== false;
      const displayedValues = [
        ...(showCurrent ? [String(current ?? '—')] : []),
        ...(showMaximum ? [String(maximum ?? '—')] : [])
      ].join(' / ');
      // Legacy cards used the caption as the numeric label. New cards store
      // its position independently, allowing both title and exact values.
      const separateCaption = part.captionPlacement !== undefined;
      const captionText = render(part.label || '');
      const caption = separateCaption ? displayedValues : captionText || displayedValues;
      const placement = ['inside', 'left', 'right', 'below'].includes(part.barLabelPlacement)
        ? part.barLabelPlacement
        : part.barTextInside
          ? 'inside'
          : 'below';
      outer.append(fill);
      const barContent = node('div', undefined, 'meter-content');
      const external = caption ? node('small', caption, 'meter-external-value') : null;
      if (placement === 'inside' && caption) {
        outer.classList.add('has-overlay');
        const label = node('span', caption, 'meter-label');
        if (hexColor(part.textColor)) {
          label.style.color = part.textColor;
        }
        outer.append(label);
      }
      outer.setAttribute('role', 'progressbar');
      outer.setAttribute('aria-valuemin', '0');
      outer.setAttribute('aria-valuemax', '100');
      outer.setAttribute('aria-valuenow', String(Math.round(percent)));
      outer.setAttribute('aria-valuetext', accessibilityLabel);
      if ((placement === 'left' || placement === 'right') && external) {
        const layout = node('div', undefined, 'meter-layout');
        layout.classList.add('value-' + placement);
        if (placement === 'left') {
          layout.append(external, outer);
        } else {
          layout.append(outer, external);
        }
        barContent.append(layout);
      } else {
        barContent.append(outer);
        if (placement === 'below' && external) {
          barContent.append(external);
        }
      }
      if (separateCaption && captionText) {
        const captionNode = node('small', captionText, 'meter-caption');
        if (hexColor(part.textColor)) captionNode.style.color = part.textColor;
        switch (part.captionPlacement) {
          case 'left':
          case 'right': {
            const wrap = node('div', undefined, 'meter-caption-row');
            wrap.classList.add('caption-' + part.captionPlacement);
            if (part.captionPlacement === 'left') wrap.append(captionNode, barContent);
            else wrap.append(barContent, captionNode);
            element.append(wrap);
            break;
          }
          case 'below':
            element.append(barContent, captionNode);
            break;
          case 'inside':
            captionNode.classList.add('meter-caption-inside');
            outer.append(captionNode);
            element.append(...barContent.children);
            break;
          default:
            element.append(captionNode, ...barContent.children);
        }
      } else {
        // Preserve the legacy DOM structure for cards with no separate caption.
        element.append(...barContent.children);
      }
      break;
    }
    case 'button': {
      const button = node('button', render(part.text || 'Action'));
      button.type = 'button';
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (part.action === 'details') {
          onOpenDetails?.();
        } else if (part.action === 'command') {
          onCommand?.();
        } else if (part.action === 'library') {
          onLibraryAction?.(part.actionId);
        }
      });
      element.append(button);
      break;
    }
  }
  return element;
}
function group(parts, host, engine, linked, handlers) {
  for (const part of parts) {
    host.append(renderPart(part, engine, linked, handlers));
  }
}
export function renderComposedCard(
  spec,
  engine,
  { editing = false, selected = false, expanded = false, onEdit, onExpand, onFocus, onCommand, onLibraryAction } = {}
) {
  const props = spec.props ?? {},
    linked = linkedProperties(spec);
  const card = node(
    'article',
    undefined,
    'sheet-card composed-card' + (selected ? ' selected' : '')
  );
  card.dataset.elementId = spec.id;
  const width = Math.max(1, Math.min(3, Number(spec.grid?.span) || 1)),
    col = Number(spec.grid?.column);
  card.dataset.span = String(width);
  card.tabIndex = 0;
  if (Number.isInteger(col) && col >= 1 && col + width <= 4) {
    card.style.gridColumn = col + ' / span ' + width;
  }
  colors(card, props.appearance ?? {});
  if (props.appearance?.transparent === true) {
    card.classList.add('transparent-shell');
    card.style.background = 'transparent';
    card.style.border = 'none';
    card.style.boxShadow = 'none';
  }
  if (props.tooltip) {
    card.title = interpolate(props.tooltip, engine, linked);
  }
  const mode = effectiveDetailMode(spec, engine, linked),
    appearance = props.appearance ?? {};
  if (appearance.header !== false) {
    const header = node('div', undefined, 'composed-header');
    if (hexColor(appearance.headerBackground)) {
      header.style.backgroundColor = appearance.headerBackground;
      header.classList.add('custom-header-background');
    }
    if (hexColor(appearance.headerForeground)) {
      header.style.color = appearance.headerForeground;
    }
    const name = node('span', undefined, 'composed-header-title');
    if (spec.icon) {
      name.append(node('span', spec.icon, 'composed-header-icon'));
    }
    name.append(node('span', interpolate(spec.text ?? '', engine, linked)));
    header.append(name);
    if (!editing && mode !== 'none') {
      header.append(
        node('span', mode === 'expand' ? (expanded ? '⌃' : '⌄') : '⤢', 'composed-detail-flag')
      );
    }
    card.append(header);
  }
  if (appearance.header === false && !editing && mode !== 'none') {
    const flag = node(
      'span',
      mode === 'expand' ? (expanded ? '⌃' : '⌄') : '⤢',
      'composed-detail-flag'
    );
    flag.style.alignSelf = 'flex-end';
    flag.style.margin = '8px';
    card.append(flag);
  }
  const handlers = {
    onCommand,
    onLibraryAction,
    onOpenDetails: () =>
      mode === 'expand' ? onExpand?.() : mode === 'focus' ? onFocus?.() : undefined
  };
  const visibleDisplay = visibleParts(spec, engine, linked, 'display');
  const body = node('div', undefined, 'composed-body');
  group(visibleDisplay, body, engine, linked, handlers);
  // Empty display content has no placeholder: expandable-only cards show just the header.
  // A false condition occupies absolutely no row, padding or placeholder.
  if (body.children.length) {
    card.append(body);
  }
  // An entirely empty, headerless card has no visible or focused content to open.
  if (
    !editing &&
    appearance.header === false &&
    !body.children.length &&
    !visibleParts(spec, engine, linked, 'focus').length &&
    !visibleParts(spec, engine, linked, 'expanded').length
  ) {
    card.hidden = true;
  }
  if (mode === 'expand' && expanded) {
    const panel = node('div', undefined, 'composed-expanded');
    group(visibleParts(spec, engine, linked, 'expanded'), panel, engine, linked, handlers);
    card.append(panel);
  }
  if (editing || mode !== 'none') {
    card.classList.add('clickable');
    card.setAttribute('role', 'button');
    const action = () => {
      if (editing) {
        onEdit?.();
      } else if (mode === 'expand') {
        onExpand?.();
      } else if (mode === 'focus') {
        onFocus?.();
      }
    };
    card.addEventListener('click', event => {
      if (event.target.closest('button')) {
        return;
      }
      event.stopPropagation?.();
      action();
    });
    card.addEventListener('keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('button')) {
        event.preventDefault();
        event.stopPropagation?.();
        action();
      }
    });
  }
  return card;
}
export function renderFocusedContent(spec, engine, host, { onCommand, onLibraryAction } = {}) {
  host.replaceChildren();
  const linked = linkedProperties(spec);
  group(visibleParts(spec, engine, linked, 'display'), host, engine, linked, { onCommand, onLibraryAction });
  group(visibleParts(spec, engine, linked, 'focus'), host, engine, linked, { onCommand, onLibraryAction });
}
