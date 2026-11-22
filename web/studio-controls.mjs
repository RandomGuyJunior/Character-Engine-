/**
 * Shared Character Studio control widgets, dialogs and autocomplete.
 *
 * This module owns only transient DOM state. The character, formula index and
 * presentation stay owned by the caller; no independent Engine is created.
 */
export function createStudioControls({ $, state, fieldSuggestions, hexColor }) {
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    if (cls) {
      node.className = cls;
    }
    return node;
  };
  let toastTimeout;
  const notify = (message, isError = false) => {
    const toast = $('toast');
    clearTimeout(toastTimeout);
    toast.hidden = false;
    toast.classList.remove('is-leaving');
    toast.textContent = String(message);
    toast.classList.toggle('error', isError);
    toastTimeout = setTimeout(() => dismissToast(), isError ? 7200 : 3700);
  };
  function dismissToast() {
    const toast = $('toast');
    clearTimeout(toastTimeout);
    if (toast.hidden) {
      return;
    }
    toast.classList.add('is-leaving');
    setTimeout(() => {
      if (toast.classList.contains('is-leaving')) {
        toast.hidden = true;
      }
    }, 260);
  }
  $('toast').addEventListener('click', dismissToast);
  const field = (label, value, handler, opts = {}) => {
    const wrap = el('label'),
      input = el(opts.multiline ? 'textarea' : 'input');
    wrap.append(helpLabel(label, opts.help));
    if (!opts.multiline) {
      input.type = opts.type ?? 'text';
    }
    input.value = value === undefined ? '' : String(value);
    input.disabled = Boolean(opts.disabled);
    if (opts.placeholder) {
      input.placeholder = opts.placeholder;
    }
    if (opts.multiline) {
      input.rows = opts.rows ?? 3;
    }
    if (opts.maxLength) {
      input.maxLength = opts.maxLength;
    }
    wrap.append(input);
    if (opts.formulaAutocomplete) {
      attachFormulaCompletion(wrap, input);
    }
    if (opts.colorPicker) {
      const picker = el('input');
      picker.type = 'color';
      picker.value = hexColor(input.value) ? input.value : (opts.colorFallback ?? '#a9784b');
      picker.title = 'Choose color';
      picker.setAttribute('aria-label', 'Choose ' + label + ' color');
      picker.addEventListener('input', () => {
        input.value = picker.value;
      });
      picker.addEventListener('change', () =>
        input.dispatchEvent(new Event('change', { bubbles: true }))
      );
      wrap.append(picker);
    }
    if (handler) {
      // Only commit actual edits on blur/change, avoiding redundant revisions and
      // separate Save buttons for every inspector field.
      const initial = input.value;
      input.addEventListener('change', async () => {
        if (input.value === initial) {
          return;
        }
        try {
          await handler(input.value);
        } catch (e) {
          notify(e.message, true);
        }
      });
    }
    return wrap;
  };
  function button(label, handler, cls = '') {
    const b = el('button', label, cls);
    b.type = 'button';
    b.title = /delete|remove/i.test(label)
      ? 'Remove the selected item; confirmation may be required.'
      : /move|↑|↓/i.test(label)
        ? 'Change the order or position of this item.'
        : /add|create/i.test(label)
          ? 'Create a new configurable item.'
          : label;
    b.addEventListener('click', event => {
      event.stopPropagation();
      try {
        const result = handler(event);
        if (result?.catch) {
          result.catch(e => notify(e.message, true));
        }
      } catch (e) {
        notify(e.message, true);
      }
    });
    return b;
  }
  function selectField(label, values, selected, onChange, help) {
    const wrap = el('label'),
      select = el('select');
    wrap.append(helpLabel(label, help));
    for (const [value, caption] of values) {
      const o = el('option', caption);
      o.value = value;
      o.selected = value === String(selected ?? '');
      select.append(o);
    }
    select.addEventListener('change', () => {
      const x = onChange(select.value);
      if (x?.catch) {
        x.catch(e => notify(e.message, true));
      }
    });
    wrap.append(select);
    return wrap;
  }
  const helpCopy = {
    'Property name':
      'Unique readable reference for this character value. Use its name in formulas.',
    'Data type': 'The kind of data accepted: number, text, boolean or JSON.',
    'Value or formula': 'Enter a literal or a safe formula referencing other properties.',
    'Parent property':
      'Organizes this property under another. If admission rules apply, a move may be refused.',
    'Subvalue ID': 'Identifier referenced as property.subvalue inside formulas.',
    'Bar caption (optional)': 'Optional caption; otherwise show current / maximum automatically.',
    'Current / HP value':
      'Numeric property or subvalue that determines the filled portion of the bar.',
    'Maximum / Max HP': 'Maximum numeric value represented by a full progress bar.',
    'Component width': 'Number of columns this component spans inside its card.',
    'Visibility condition (optional)':
      'Hide the component when its linked property fails the configured condition.'
  };
  function helpLabel(text, description) {
    const content = description || helpCopy[text] || 'Configure ' + text.toLowerCase() + '.';
    const container = el('span', null, 'label-with-help');
    container.append(el('span', text));
    const icon = el('button', '?', 'help-icon');
    icon.type = 'button';
    icon.title = content;
    icon.setAttribute('aria-label', 'Help: ' + text);
    icon.setAttribute('aria-expanded', 'false');
    icon.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const existing = container.querySelector('.help-popover');
      if (existing) {
        existing.remove();
        icon.setAttribute('aria-expanded', 'false');
        return;
      }
      const pop = el('span', content, 'help-popover');
      pop.setAttribute('role', 'status');
      container.append(pop);
      icon.setAttribute('aria-expanded', 'true');
    });
    container.append(icon);
    return container;
  }
  /** One native, themed dialog; field values are collected and committed together. */
  function editDialog({ title, description = '', fields = [], submit = 'Save', onSave }) {
    const dialog = $('editor-dialog'),
      form = $('editor-form'),
      host = $('editor-dialog-fields');
    $('editor-dialog-title').textContent = title;
    $('editor-dialog-description').textContent = description;
    $('editor-submit').textContent = submit;
    host.replaceChildren();
    const controls = new Map();
    for (const spec of fields) {
      const wrap = el(spec.type === 'choice-list' ? 'fieldset' : 'label');
      wrap.className = 'config-field';
      if (spec.type === 'textarea' || spec.wide) {
        wrap.classList.add('wide');
      }
      wrap.append(helpLabel(spec.label, spec.help));
      let control;
      if (spec.type === 'choice-list') {
        // Radio cards are native controls; the hidden value is collected by
        // the existing dialog submit path without introducing separate state.
        control = el('input');
        control.type = 'hidden';
        control.value = String(spec.value ?? spec.options?.[0]?.[0] ?? '');
        const choices = el('div', null, 'component-choice-grid');
        for (const [value, title, description] of spec.options ?? []) {
          const item = el('label', null, 'component-choice');
          const radio = el('input');
          radio.type = 'radio';
          radio.name = spec.key + '-option';
          radio.value = value;
          radio.checked = value === control.value;
          radio.addEventListener('change', () => {
            control.value = value;
          });
          item.append(radio, el('strong', title), el('small', description ?? ''));
          choices.append(item);
        }
        wrap.append(choices);
      } else if (spec.type === 'select') {
        control = el('select');
        for (const [value, label] of spec.options ?? []) {
          const o = el('option', label);
          o.value = value;
          control.append(o);
        }
        control.value = String(spec.value ?? '');
      } else {
        control = el(spec.type === 'textarea' ? 'textarea' : 'input');
        if (spec.type !== 'textarea') {
          control.type = spec.type ?? 'text';
        }
        control.value = String(spec.value ?? '');
        if (spec.type === 'textarea') {
          control.rows = spec.rows ?? 4;
        }
      }
      control.name = spec.key;
      control.required = !!spec.required;
      if (spec.placeholder) {
        control.placeholder = spec.placeholder;
      }
      if (spec.maxLength) {
        control.maxLength = spec.maxLength;
      }
      wrap.append(control);
      host.append(wrap);
      controls.set(spec.key, control);
      if (spec.colorPicker) {
        const picker = el('input');
        picker.type = 'color';
        picker.value = hexColor(control.value) ? control.value : (spec.colorFallback ?? '#a9784b');
        picker.title = 'Choose color';
        picker.setAttribute('aria-label', 'Choose ' + spec.label + ' color');
        picker.addEventListener('input', () => {
          control.value = picker.value;
        });
        wrap.append(picker);
      }
      if (spec.variables) {
        attachVariableCompletion(wrap, control, spec.variables);
      }
      if (spec.formulaAutocomplete) {
        attachFormulaCompletion(wrap, control);
      }
    }
    const oldSubmit = form.onsubmit,
      oldCancel = $('editor-cancel').onclick;
    const close = () => {
      dialog.close();
      form.onsubmit = oldSubmit;
      $('editor-cancel').onclick = oldCancel;
    };
    $('editor-cancel').onclick = close;
    form.onsubmit = async event => {
      event.preventDefault();
      const values = Object.fromEntries([...controls].map(([k, v]) => [k, v.value]));
      const submitButton = $('editor-submit');
      submitButton.disabled = true;
      try {
        await onSave(values);
        close();
      } catch (e) {
        notify(e.message, true);
      } finally {
        submitButton.disabled = false;
      }
    };
    dialog.showModal();
    (host.querySelector('input[type="radio"]:checked') ?? controls.values().next().value)?.focus();
  }
  function confirmDialog(message, onYes) {
    editDialog({
      title: 'Confirm action',
      description: message,
      submit: 'Confirm',
      fields: [],
      onSave: onYes
    });
  }
  /** VS Code-like variable completion after '{{' with only linked subvalues. */
  function attachVariableCompletion(wrap, input, properties) {
    if (!properties?.length) {
      return;
    }
    const surface = el('div', null, 'template-suggestions');
    surface.hidden = true;
    wrap.classList.add('template-field');
    wrap.append(surface);
    let choices = [],
      active = 0,
      start = 0,
      end = 0;
    const dismiss = () => {
      surface.hidden = true;
      surface.replaceChildren();
    };
    const update = () => {
      const pos = input.selectionStart ?? input.value.length;
      const prefix = input.value.slice(0, pos);
      // Typing Mana or {{Mana.current suggests a linked property value.
      const explicit = /\{\{([^{}\n]*)$/.exec(prefix);
      const bare = explicit ? null : /(?:^|[^\w.])([A-Za-z][\w.]*)$/.exec(prefix);
      if (!explicit && (!bare || bare[1].length < 2)) {
        dismiss();
        return;
      }
      start = explicit ? pos - explicit[0].length : pos - bare[1].length;
      end = pos;
      const query = (explicit ? explicit[1] : bare[1]).toLowerCase().trim();
      choices = fieldSuggestions(state.engine, properties)
        .filter(x =>
          explicit
            ? (x.path + ' ' + x.label).toLowerCase().includes(query)
            : x.path.toLowerCase().startsWith(query)
        )
        .slice(0, 12);
      if (!choices.length) {
        dismiss();
        return;
      }
      active = 0;
      surface.replaceChildren();
      surface.hidden = false;
      for (const entry of choices) {
        const option = el('button', entry.path);
        option.type = 'button';
        option.append(el('small', entry.label + ' · ' + pretty(entry.value)));
        option.addEventListener('mousedown', e => e.preventDefault());
        option.addEventListener('click', () => choose(entry.path));
        surface.append(option);
      }
    };
    const choose = path => {
      input.value = input.value.slice(0, start) + '{{' + path + '}}' + input.value.slice(end);
      const pos = start + path.length + 4;
      input.focus();
      input.setSelectionRange(pos, pos);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      dismiss();
    };
    input.addEventListener('input', update);
    input.addEventListener('click', update);
    input.addEventListener('keydown', e => {
      if (surface.hidden) {
        return;
      }
      if (e.key === 'Escape') {
        dismiss();
        e.preventDefault();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        [...surface.children].forEach((x, i) => x.classList.toggle('selected', i === active));
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        choose(choices[active].path);
      }
    });
    input.addEventListener('blur', () => {
      if (!surface.contains(document.activeElement)) {
        dismiss();
      }
    });
  }
  /** Reference completion for the value/formula editor (never runs user code). */
  function attachFormulaCompletion(wrap, input) {
    const popup = el('div', null, 'template-suggestions');
    popup.hidden = true;
    wrap.classList.add('template-field');
    wrap.append(popup);
    let choices = [],
      active = 0,
      start = 0,
      end = 0;
    const dismiss = () => {
      popup.hidden = true;
      popup.replaceChildren();
    };
    const choose = path => {
      input.value = input.value.slice(0, start) + path + input.value.slice(end);
      const caret = start + path.length;
      input.focus();
      input.setSelectionRange(caret, caret);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      dismiss();
    };
    const update = () => {
      const pos = input.selectionStart ?? input.value.length;
      const match = /(`[^`]*`(?:\.[\w]*)?|[A-Za-z_][\w.]*)$/.exec(input.value.slice(0, pos));
      if (!match || match[1].length < 2 || !state.engine) {
        dismiss();
        return;
      }
      start = pos - match[1].length;
      end = pos;
      // Search a precomputed, sorted name/ID index; typing never queries Engine.
      choices = state.formulaIndex.search(match[1], 10);
      if (!choices.length) {
        dismiss();
        return;
      }
      active = 0;
      popup.hidden = false;
      popup.replaceChildren();
      for (const item of choices) {
        const option = el('button', item.path);
        option.type = 'button';
        option.append(el('small', item.label));
        option.addEventListener('mousedown', e => e.preventDefault());
        option.addEventListener('click', () => choose(item.path));
        popup.append(option);
      }
    };
    input.addEventListener('input', update);
    input.addEventListener('keydown', event => {
      if (popup.hidden) {
        return;
      }
      if (event.key === 'Escape') {
        dismiss();
        event.preventDefault();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        [...popup.children].forEach((x, i) => x.classList.toggle('selected', i === active));
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        choose(choices[active].path);
      }
    });
    input.addEventListener('blur', () => {
      if (!popup.contains(document.activeElement)) {
        dismiss();
      }
    });
  }
  const pretty = v =>
    v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  async function api(path, method = 'GET', body) {
    const result = await fetch('/api/' + path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await result.json();
    if (!result.ok) {
      throw Object.assign(Error(data.error ?? 'Request failed'), { status: result.status });
    }
    return data;
  }

  return {
    el,
    notify,
    dismissToast,
    field,
    button,
    selectField,
    helpLabel,
    editDialog,
    confirmDialog,
    attachVariableCompletion,
    attachFormulaCompletion,
    pretty,
    api
  };
}
