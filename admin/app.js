'use strict';

const icons = {
  home: '<path d="m3 10 9-7 9 7v11h-6v-7H9v7H3z"/>',
  box: '<path d="m12 2 9 5v10l-9 5-9-5V7zm0 10 9-5M3 7l9 5v10"/>',
  store: '<path d="M4 10v11h16V10M3 9l2-6h14l2 6v2a3 3 0 0 1-5 1 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-1zM10 21v-6h4v6"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m6 6 12 12"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M2 21v-3a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v3M16 4a3 3 0 0 1 0 6m4 11v-3a4 4 0 0 0-2-4"/>',
  sync: '<path d="M20 3v6h-6M4 21v-6h6M4 9a8 8 0 0 1 14-4l2 4M4 15l2 4a8 8 0 0 0 14-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m10 2-1 3-3 1-3 1v4l2 2v3l-1 3 3 2 3-1 2 2 4-1 1-3 3-1 1-4-2-2V8l1-2-3-3-3 1-2-2z"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  list: '<path d="M5 3h10l4 4v14H5zM8 10h8m-8 4h8m-8 4h5"/>',
  warning: '<path d="m12 3 10 18H2zM12 9v5m0 3v.2"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
};


function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = icons[name];
  return svg;
}


function row(headers, values) {
  const tr = element('tr');
  values.forEach((value, index) => {
    const cell = element('td');
    cell.dataset.label = headers[index];
    const content = element('span', 'cell-value');
    content.append(value);
    cell.append(content);
    tr.append(cell);
  });
  return tr;
}

function pill(label, tone) {
  return element('span', 'pill ' + tone, label);
}


function record(symbol, tone, title, note, detail) {
  const li = element('li', 'record');
  const badge = element('span', 'record-icon ' + tone);
  badge.append(icon(symbol));
  const copy = element('div');
  copy.append(element('strong', '', title), element('small', '', note));
  li.append(badge, copy);
  if (detail) {
    const tail = element('div', 'record-detail');
    tail.append(detail);
    li.append(tail);
  }
  return li;
}


function button(label, handler, style = 'secondary') {
  const control = element('button', style, label);
  control.type = 'button';
  control.addEventListener('click', handler);
  return control;
}

function panel(title, subtitle, symbol, action) {
  const section = element('section', 'panel');
  const header = element('header', 'panel-header');
  const heading = element('div');
  heading.append(icon(symbol), element('h2', '', title), element('p', '', subtitle));
  header.append(heading);
  if (action) header.append(action);
  section.append(header);
  return section;
}

function sectionLink(target, text, className = 'metric-link') {
  const link = element('a', className, text);
  link.href = '#' + target;
  return link;
}

function routeLink(key) {
  return sectionLink(key, routes[key][0] + ' →', 'secondary route-link');
}

function table(headers, scrollable = false) {
  const view = element('table', 'data-table');
  const heading = view.createTHead().insertRow();
  headers.forEach(title => {
    const cell = element('th', '', title);
    cell.scope = 'col';
    heading.append(cell);
  });
  const body = view.createTBody();
  if (scrollable) view.classList.add('monitor-table');
  return { view, update: rows => body.replaceChildren(...rows.map(values => row(headers, values))) };
}

function stats(entries) {
  const list = element('dl', 'stat-list');
  entries.forEach(([name, value]) => {
    const item = element('div');
    const detail = element('dd');
    detail.append(value instanceof Node ? value : String(value));
    item.append(element('dt', '', name), detail);
    list.append(item);
  });
  return list;
}


let controlNumber = 0;

function formControl(tag) {
  const control = element(tag);
  control.id = 'admin-control-' + ++controlNumber;
  return control;
}

function selectControl(items, selected = '') {
  const control = formControl('select');
  items.forEach(([value, label]) => {
    const option = element('option', '', label);
    option.value = value;
    control.append(option);
  });
  control.value = selected;
  return control;
}

function field(label, control) {
  const wrap = element('label', 'field');
  wrap.append(element('span', '', label), control);
  return wrap;
}

function inputControl(type, value = '') {
  const control = formControl('input');
  control.type = type;
  control.value = value;
  return control;
}

function filters() {
  return element('div', 'filters section-filters');
}

const byId = id => document.getElementById(id);
const quantity = new Intl.NumberFormat('ru-RU');
const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const precise = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const formatDate = value => value && Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—';
const count = value => value == null ? '—' : quantity.format(value);
const textValue = value => value ?? '—';
const syncTypes = { stock: 'Остатки', full: 'Полное обновление' };
const outcomes = { success: ['Успешно', 'good'], failed: ['Ошибка', 'danger'], running: ['Выполняется', 'warning'] };
const priceStatuses = {
  confirmed: ['Подтверждена', 'good'], retained_confirmed: ['Не обновлена', 'warning'],
  manual_fallback: ['Резервная цена', 'warning'], unknown: ['Нет данных', 'warning'],
};
const stockStatuses = {
  available: ['В наличии', 'good'], unavailable: ['Нет в наличии', 'danger'],
  zero: ['Нет в наличии', 'danger'], negative: ['Нет в наличии · отрицательный остаток', 'warning'],
  unknown: ['Нет данных', 'warning'],
};
const editableFields = { name: 'Название', category: 'Категория', brand: 'Бренд', line: 'Линейка', taste: 'Вкус' };
const pricePill = item => pill(...(item.priceError ? ['Ошибка цены', 'warning'] : priceStatuses[item.priceStatus]));
const options = values => values.map(value => [value, value]);
const duration = ms => ms == null ? '—' : precise.format(ms / 1000) + ' с';
const screen = byId('screen');
const dialog = byId('editor');
const details = byId('editor-fields');
const editorActions = byId('editor-actions');
let screenRequest;
let dialogRequest;

class ApiError extends Error {}

async function api(resource, query, signal, method = 'GET', body) {
  const suffix = query?.size ? '?' + query : '';
  const request = { signal, method, cache: 'no-store' };
  if (body !== undefined) {
    request.headers = { 'Content-Type': 'application/json' };
    request.body = JSON.stringify(body);
  }
  const response = await fetch('/api/admin/v1' + resource + suffix, request);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(body.error || 'Не удалось получить данные (HTTP ' + response.status + ')');
  }
  return response.json();
}

function loading(target, label = 'Загрузка данных…') {
  const message = element('p', 'caption', label);
  message.setAttribute('role', 'status');
  target.replaceChildren(message);
  target.setAttribute('aria-busy', 'true');
}

function loadError(target, error, retry) {
  const wrap = element('div', 'api-message');
  const message = element('p', 'caption api-error', error instanceof ApiError ? error.message : 'Не удалось загрузить данные.');
  message.setAttribute('role', 'alert');
  wrap.append(message, button('Повторить', retry));
  target.replaceChildren(wrap);
  target.removeAttribute('aria-busy');
}

function disabledAction(label) {
  const control = button(label, () => {});
  control.disabled = true;
  control.title = 'Недоступно в этой сборке';
  return control;
}

function openDetails(title, read, render) {
  editorActions.replaceChildren();
  editorActions.hidden = true;
  dialogRequest?.abort();
  const request = new AbortController();
  dialogRequest = request;
  byId('editor-title').textContent = title;
  loading(details);
  if (!dialog.open) dialog.showModal();
  async function refresh() {
    loading(details);
    try {
      const data = await read(request.signal);
      if (request.signal.aborted) return;
      details.replaceChildren(...render(data, request.signal));
      details.removeAttribute('aria-busy');
    } catch (error) {
      if (!request.signal.aborted) loadError(details, error, refresh);
    }
  }
  refresh();
}

function pagedView({ listing, target, parameters, resource, render, signal, loadLabel, onPage = () => {} }) {
  const pager = element('div', 'pagination');
  const message = element('div', 'caption');
  const size = selectControl(options(['10', '25', '50', '100']), '25');
  let page = 1;
  let active;
  let debounce;
  const previous = button('← Назад', () => { page--; refresh(); });
  const next = button('Далее →', () => { page++; refresh(); });
  previous.disabled = next.disabled = true;
  pager.append(message, field('На странице', size), previous, next);
  size.addEventListener('change', () => reset());
  target.append(listing.view, pager);
  signal.addEventListener('abort', () => { active?.abort(); clearTimeout(debounce); }, { once: true });

  async function refresh() {
    clearTimeout(debounce);
    active?.abort();
    if (signal.aborted) return;
    const request = new AbortController();
    active = request;
    previous.disabled = next.disabled = true;
    loading(message, loadLabel);
    try {
      const query = parameters();
      query.set('page', page);
      query.set('limit', size.value);
      const result = await api(resource, query, request.signal);
      if (request.signal.aborted) return;
      const pages = Math.max(1, Math.ceil(result.total / result.limit));
      if (page > pages) {
        page = pages;
        return refresh();
      }
      onPage(result);
      listing.update(result.items.map(render));
      message.replaceChildren(element('p', 'caption', result.total
        ? 'Найдено ' + count(result.total) + ' · страница ' + page + ' из ' + pages
        : 'По выбранным условиям ничего не найдено'));
      message.setAttribute('role', 'status');
      message.removeAttribute('aria-busy');
      previous.disabled = page === 1;
      next.disabled = page >= pages;
    } catch (error) {
      if (!request.signal.aborted) {
        onPage(null);
        listing.update([]);
        loadError(message, error, refresh);
      }
    }
  }

  function reset(delayed = false) {
    clearTimeout(debounce);
    active?.abort();
    page = 1;
    if (delayed) {
      previous.disabled = next.disabled = true;
      debounce = setTimeout(refresh, 200);
    } else refresh();
  }

  return { refresh, reset };
}

function selectFilter(label, values, all, selected = '') {
  const control = selectControl([['', all], ...values], selected);
  if (control.selectedIndex < 0) control.value = '';
  return { control, view: field(label, control) };
}

function stockTable(stores, item) {
  const names = new Map(stores.map(store => [store.id, store.name]));
  const tableView = table(['Магазин', 'Наличие']);
  tableView.update(item.stocks.map(stock => [
    names.get(stock.storeId) ?? stock.storeId, pill(...stockStatuses[stock.status]),
  ]));
  return tableView.view;
}

function statusMessage() {
  const message = element('p', 'caption');
  message.setAttribute('role', 'status');
  return message;
}

function showProduct(id, stores, facets, onChanged) {
  dialog.classList.add('product-editor');
  dialog.classList.remove('sync-report');
  const resource = '/products/' + encodeURIComponent(id);
  openDetails('Карточка товара · ' + id, signal => api(resource, null, signal), (item, signal) => {
    const values = stats([
      ['Исходное название Saby', textValue(item.sourceName)], ['Цена', item.price == null ? '—' : money.format(item.price)],
      ['Статус цены', pricePill(item)], ['Подтверждение цены · МСК', formatDate(item.priceConfirmedAt)],
      ['Видимость', item.hidden ? item.categoryHidden ? 'Скрыт категорией' : 'Скрыт' : 'Показывается'],
    ]);
    const result = [values];
    if (item.writable) {
      const grid = element('div', 'product-edit-grid');
      const edits = Object.entries(editableFields).map(([key, label]) => {
        const input = key === 'category' ? selectControl(options(facets.categories), item[key])
          : inputControl('text', item[key] ?? '');
        if (key !== 'category') input.maxLength = 250;
        const wrap = element('div', 'product-edit-field');
        wrap.append(field(label, input));
        const reset = inputControl('checkbox');
        if (Object.hasOwn(item.overrides, key)) {
          const toggle = element('label', 'selection-toggle caption');
          toggle.append(reset, 'Сбросить параметр');
          const baseline = textValue(item.base[key]);
          wrap.append(toggle, element('p', 'caption product-baseline', 'После сброса: ' + baseline));
          reset.addEventListener('change', () => { input.disabled = reset.checked; });
        }
        grid.append(wrap);
        return { key, label, input, reset };
      });
      const message = statusMessage();
      async function submit(endpoint, method, payload) {
        const buttons = [...editorActions.querySelectorAll('button:not(:disabled)')];
        buttons.forEach(control => { control.disabled = true; });
        message.textContent = 'Сохранение…';
        try {
          const response = await api(endpoint, null, signal, method, { ...payload, version: item.version });
          if (signal.aborted) return;
          if (!response.changed) {
            message.textContent = 'Изменений нет.';
            return;
          }
          dialog.close();
          onChanged('Сохранено · операция №' + response.operationId);
        } catch (error) {
          if (!signal.aborted) message.textContent = error.message || 'Не удалось сохранить изменения.';
        } finally {
          buttons.forEach(control => { control.disabled = false; });
        }
      }
      const save = button('Сохранить', () => {
        const changed = edits.filter(({ key, input, reset }) => !reset.checked && input.value.trim() !== (item[key] ?? ''));
        const cleared = edits.filter(({ reset }) => reset.checked);
        if (changed.some(({ input }) => !input.value.trim())) {
          message.textContent = 'Заполните изменённое поле или выберите его сброс.';
          return;
        }
        if (cleared.length && !window.confirm('Сбросить параметры?\n' +
          cleared.map(({ key, label }) => label + ': ' + textValue(item[key]) + ' → ' + textValue(item.base[key])).join('\n'))) return;
        const changes = Object.fromEntries(changed.map(({ key, input }) => [key, input.value.trim()]));
        const payload = { changes };
        if (cleared.length) payload.reset = cleared.map(({ key }) => key);
        submit(resource, 'PATCH', payload);
      }, 'primary');
      const overridden = edits.filter(({ key }) => Object.hasOwn(item.overrides, key));
      const resetAll = button('Сбросить все поля', () => {
        if (window.confirm('Сбросить все ручные правки?\n' +
          overridden.map(({ key, label }) => label + ': ' + textValue(item[key]) + ' → ' + textValue(item.base[key])).join('\n'))) {
          submit(resource, 'PATCH', { reset: 'all' });
        }
      });
      resetAll.disabled = !overridden.length;
      const hidden = !item.individuallyHidden;
      const visibility = button(hidden ? 'Скрыть товар' : 'Восстановить товар', () => {
        if (window.confirm((hidden ? 'Скрыть товар?' : 'Восстановить индивидуальную видимость товара?') + '\n' + item.name)) {
          submit('/visibility', 'POST', { target: 'products', ids: [id], hidden });
        }
      });
      const reload = button('Обновить', () => showProduct(id, stores, facets, onChanged));
      editorActions.append(message, save, resetAll, visibility, reload);
      editorActions.hidden = false;
      result.push(grid);
    } else {
      result.push(stats(Object.entries(editableFields).map(([key, label]) => [label, textValue(item[key])])),
        disabledAction('Редактировать товар'));
    }
    result.push(element('h3', '', 'Наличие по магазинам'), stockTable(stores, item), disabledAction('Загрузить фото'));
    return result;
  });
}

function syncOptions(control, all, values) {
  const previous = control.value;
  control.replaceChildren(...selectControl([['', all], ...options(values)], previous).children);
  control.value = values.includes(previous) ? previous : '';
}

async function renderProducts(target, signal, stop = false) {
  const [facets, { items: stores }] = await Promise.all([api('/catalog-facets', null, signal), api('/stores', null, signal)]);
  if (signal.aborted) return;
  setMode(facets.writable);
  const section = panel(stop ? 'Стоп-лист товаров' : 'Карточки товаров',
    stop ? 'Индивидуально скрытые товары и категории' : 'Товары и наличие в магазинах', stop ? 'ban' : 'list');
  section.classList.add('products-panel');
  const params = routeParams();
  const toolbar = element('div', 'filters product-filters');
  const search = inputControl('search', params.get('q') ?? '');
  search.placeholder = 'ID или название';
  search.maxLength = 200;
  const lineSearch = inputControl('search');
  lineSearch.placeholder = 'Введите часть названия';
  const definitions = [
    ['category', 'Категория', options(facets.categories), 'Все категории'],
    ['brand', 'Бренд', options(facets.brands), 'Все бренды'],
    ['line', 'Линейка товара', options(facets.lines), 'Все линейки'],
    ['store', 'Магазин', stores.map(store => [store.id, store.name]), 'Все магазины'],
    ['availability', 'Наличие', [['available', 'В наличии'], ['unavailable', 'Нет в наличии'], ['unknown', 'Нет данных'], ['negative', 'Отрицательный остаток']], 'Любое'],
    ['priceStatus', 'Статус цены', [...Object.entries(priceStatuses).map(([id, [label]]) => [id, label]), ['error', 'Ошибка цены'], ['attention', 'Требует внимания']], 'Любой'],
  ];
  if (!stop && facets.writable) definitions.push(['visibility', 'Видимость', [['visible', 'Показываются'], ['hidden', 'Скрыты']], 'Все товары']);
  toolbar.append(field('Поиск', search));
  const controls = new Map(definitions.map(([key, label, choices, all]) => {
    if (key === 'line') toolbar.append(field('Поиск по линейкам', lineSearch));
    const input = selectFilter(label, choices, all, params.get(key) ?? '');
    toolbar.append(input.view);
    return [key, input.control];
  }));
  function cascade() {
    const category = controls.get('category').value;
    const matches = facets.combinations.filter(entry => !category || entry.category === category);
    const matchingBrands = new Set(matches.map(entry => entry.brand));
    const brands = facets.brands.filter(brand => matchingBrands.has(brand));
    syncOptions(controls.get('brand'), 'Все бренды', brands);
    const brand = controls.get('brand').value;
    const line = controls.get('line');
    const term = lineSearch.value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    const matchingLines = new Set(matches.filter(entry => !brand || entry.brand === brand).map(entry => entry.line));
    const lines = facets.lines.filter(value => matchingLines.has(value)
      && (value === line.value || value.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(term)));
    syncOptions(line, 'Все линейки', lines);
  }
  cascade();
  toolbar.append(button('Сбросить фильтры', () => {
    search.value = lineSearch.value = '';
    for (const control of controls.values()) control.value = '';
    cascade();
    page.reset();
  }));
  const headers = ['ID', 'Исходное название Saby', 'Название', 'Категория', 'Цена', 'Наличие', 'Действие'];
  const selected = new Set();
  const selectedCategories = new Set();
  const rowChecks = [];
  const message = statusMessage();
  let version = facets.version;
  let saving = false;
  let loaded = false;
  if (facets.writable) headers.unshift('Выбор');
  const listing = table(headers);
  const bulk = element('div', 'product-bulk');
  const all = inputControl('checkbox');
  const selectPage = element('label', 'selection-toggle');
  selectPage.append(all, 'Выбрать все на странице');
  const changeProducts = [
    button('Скрыть выбранные', () => changeVisibility('products', selected, true)),
    button('Восстановить выбранные', () => changeVisibility('products', selected, false)),
  ];
  const changeCategories = [
    button('Скрыть категории', () => changeVisibility('categories', selectedCategories, true)),
    button('Восстановить категории', () => changeVisibility('categories', selectedCategories, false)),
  ];
  const applySelection = () => {
    all.disabled = saving || !rowChecks.length;
    all.checked = rowChecks.length > 0 && rowChecks.every(control => control.checked);
    all.indeterminate = !all.checked && selected.size > 0;
    for (const control of changeProducts) control.disabled = saving || !loaded || !selected.size;
    for (const control of changeCategories) control.disabled = saving || !loaded || !selectedCategories.size;
  };
  all.addEventListener('change', () => {
    selected.clear();
    for (const control of rowChecks) {
      control.checked = all.checked;
      if (all.checked) selected.add(control.value);
    }
    applySelection();
  });
  const categoryChoices = new Map();
  function showCategoryState() {
    for (const [category, label] of categoryChoices) {
      label.textContent = category + (facets.hiddenCategories.includes(category) ? ' · Скрыта' : '');
    }
  }
  async function changeVisibility(kind, selection, hidden) {
    if (saving || !selection.size || !window.confirm((hidden ? 'Скрыть выбранные' : 'Восстановить выбранные') +
      (kind === 'products' ? ' товары? ' : ' категории? ') + count(selection.size))) return;
    saving = true;
    applySelection();
    try {
      const response = await api('/visibility', null, signal, 'POST', { version, target: kind, ids: [...selection], hidden });
      if (signal.aborted) return;
      if (kind === 'categories') {
        const updated = new Set(facets.hiddenCategories);
        for (const category of selection) {
          if (hidden) updated.add(category);
          else updated.delete(category);
        }
        facets.hiddenCategories = [...updated];
        selection.clear();
        for (const control of target.querySelectorAll('.stop-choice input')) control.checked = false;
        showCategoryState();
      }
      message.textContent = response.changed ? 'Сохранено · операция №' + response.operationId : 'Изменений нет.';
      await page.refresh();
    } catch (error) {
      if (!signal.aborted) {
        message.textContent = error.message;
        try {
          const updated = await api('/catalog-facets', null, signal);
          facets.hiddenCategories = updated.hiddenCategories;
          showCategoryState();
        } catch {}
        await page.refresh();
      }
    } finally {
      saving = false;
      applySelection();
    }
  }
  if (facets.writable && stop) {
    const categories = panel('Видимость категорий', 'Индивидуальные настройки товаров сохраняются', 'list');
    const choices = element('div', 'stop-picker-results');
    for (const category of facets.categories) {
      const control = inputControl('checkbox', category);
      const label = element('span');
      const wrap = element('label', 'stop-choice selection-toggle');
      wrap.append(control, label);
      choices.append(wrap);
      categoryChoices.set(category, label);
      control.addEventListener('change', () => {
        if (control.checked) selectedCategories.add(category);
        else selectedCategories.delete(category);
        applySelection();
      });
    }
    showCategoryState();
    const actions = element('div', 'product-bulk');
    actions.append(...changeCategories);
    categories.append(choices, actions);
    target.replaceChildren(categories, section);
  } else target.replaceChildren(section);
  section.append(toolbar);
  if (facets.writable) {
    bulk.append(selectPage, ...changeProducts);
    section.append(bulk, message);
  } else section.append(element('p', 'caption', 'Редактирование и стоп-лист недоступны в режиме чтения.'));
  const page = pagedView({
    listing, target: section, signal, resource: '/products', loadLabel: 'Загрузка товаров…',
    parameters: () => {
      const query = new URLSearchParams([['q', search.value], ...[...controls].map(([key, control]) => [key, control.value])]);
      if (stop && params.get('visibility') !== 'all') query.set('visibility', 'individual');
      return query;
    },
    onPage: result => {
      selected.clear();
      rowChecks.length = 0;
      loaded = Boolean(result);
      if (result) version = result.version;
      applySelection();
    },
    render: item => {
      const price = element('span', 'product-name', item.price == null ? '—' : money.format(item.price));
      price.append(pricePill(item));
      const action = button('Открыть', () => openItem(item.id));
      action.setAttribute('aria-label', 'Открыть товар ' + item.id);
      const name = element('span', 'product-name', item.name);
      if (item.hidden) name.append(pill(item.individuallyHidden ? 'Скрыт' : 'Скрыт категорией', 'warning'));
      const cells = [item.id, textValue(item.sourceName), name, textValue(item.category), price,
        pill(...stockStatuses[item.storeStock?.status ?? item.availabilityStatus ?? item.availability]), action];
      if (facets.writable) {
        const control = inputControl('checkbox', item.id);
        control.setAttribute('aria-label', 'Выбрать товар ' + item.id);
        control.addEventListener('change', () => {
          if (control.checked) selected.add(item.id);
          else selected.delete(item.id);
          applySelection();
        });
        rowChecks.push(control);
        applySelection();
        cells.unshift(control);
      }
      return cells;
    },
  });
  function openItem(id) {
    showProduct(id, stores, facets, async note => {
      message.textContent = note;
      try {
        const updated = await api('/catalog-facets', null, signal);
        Object.assign(facets, updated);
        cascade();
      } catch {}
      await page.refresh();
    });
  }
  search.addEventListener('input', () => page.reset(true));
  lineSearch.addEventListener('input', () => {
    const line = controls.get('line');
    const previous = line.value;
    cascade();
    if (line.value !== previous) page.reset();
  });
  for (const [key, control] of controls) control.addEventListener('change', () => {
    if (key === 'category' || key === 'brand') cascade();
    page.reset();
  });
  if (stop) {
    const showAll = inputControl('checkbox');
    showAll.checked = params.get('visibility') === 'all';
    const toggle = element('label', 'selection-toggle');
    toggle.append(showAll, 'Показывать все товары для добавления');
    toolbar.prepend(toggle);
    showAll.addEventListener('change', () => {
      params.set('visibility', showAll.checked ? 'all' : 'individual');
      page.reset();
    });
  }
  const opened = params.get('open');
  if (opened) openItem(opened);
  await page.refresh();
}
function stateAppearance(run) {
  if (run.outcome === 'success' && run.warnings > 0) return ['С предупреждениями', 'warning'];
  return outcomes[run.outcome] ?? ['Неизвестно', 'neutral'];
}

function runLink(run, label) {
  return sectionLink('sync?run=' + encodeURIComponent(run.id), label);
}

function metricCards(entries) {
  const grid = element('section', 'metrics');
  grid.setAttribute('aria-label', 'Сводка по каталогу');
  for (const [symbol, tone, title, value, note, target] of entries) {
    const card = target ? sectionLink(target, '', 'metric ' + tone) : element('article', 'metric ' + tone);
    const copy = element('div');
    copy.append(element('h2', '', title), element('strong', '', value), element('p', '', note));
    card.append(icon(symbol), copy);
    grid.append(card);
  }
  return grid;
}

async function renderDashboard(target, signal) {
  const data = await api('/dashboard', null, signal);
  if (signal.aborted) return;
  setMode(data.writable);
  const { totals, runs } = data;
  const latest = runs[0];
  const metrics = metricCards([
    ['box', 'pink', 'Всего товаров', count(totals.products), 'Позиций в каталоге', 'products'],
    ['store', 'cyan', 'Охват магазинов', count(totals.stores), 'Магазинов в каталоге'],
    ['sync', 'cyan', 'Последняя синхронизация', latest ? formatDate(latest.startedAt) : '—',
      latest ? 'МСК · ' + stateAppearance(latest)[0] : 'Журнал пуст', latest ? 'sync?run=' + latest.id : 'sync'],
    ['clock', 'cyan', 'Длительность', duration(latest?.durationMs), 'Последний запуск'],
  ]);
  const schedule = panel('Расписание', 'Локальная сборка', 'clock');
  schedule.append(element('p', 'caption', 'Автоматическая синхронизация не настроена.'));
  const sync = panel('Ошибки синхронизации', 'Последний запуск', 'warning', routeLink('sync'));
  if (!latest) sync.append(element('p', 'caption', 'В тестовой SQLite пока нет запусков синхронизации.'));
  else if (latest.error) sync.append(element('p', 'caption api-error', latest.error));
  else sync.append(stats([
    ['Результат', pill(...stateAppearance(latest))],
    ['Ошибки запросов цен', count(latest.prices.requestErrors)], ['Предупреждения', count(latest.warnings)],
  ]));
  const grid = element('div', 'monitor-grid');
  grid.append(sync, schedule);
  target.replaceChildren(metrics, grid);
}

function showRun(id) {
  dialog.classList.remove('product-editor');
  dialog.classList.add('sync-report');
  openDetails('Журнал синхронизации · ' + id, signal => api('/sync/runs/' + encodeURIComponent(id), null, signal), run => {
    const [caption, tone] = stateAppearance(run);
    const tableView = table(['Магазин', 'Запросы', 'В наличии', 'Отрицательные', 'Неизвестные', 'Расхождения']);
    tableView.update(run.stores.map(store => [store.name, count(store.requests), count(store.positive), count(store.negative),
      count(store.unknown), count(store.sampleDifferences)]));
    const fields = [stats([
      ['Режим', syncTypes[run.mode] ?? run.mode], ['Результат', pill(caption, tone)],
      ['Начало · МСК', formatDate(run.startedAt)], ['Завершение', formatDate(run.endedAt)],
      ['Длительность', duration(run.durationMs)], ['Запросы', count(run.requests)], ['Повторы', count(run.retries)],
      ['Позиций', count(run.positions)], ['Длительность этапа цен', duration(run.priceSeconds == null ? null : run.priceSeconds * 1000)],
      ['Длительность этапа остатков', duration(run.stockSeconds == null ? null : run.stockSeconds * 1000)],
      ['Запись в SQLite', duration(run.writeMs)], ['Подтверждённые цены', count(run.prices.confirmed)],
      ['Предыдущие цены', count(run.prices.retained)], ['Ручные цены', count(run.prices.manual)],
      ['Ошибки запросов цен', count(run.prices.requestErrors)], ['Блокирующие цены', count(run.prices.blocking)],
      ['Обнаружено новых', count(run.assortment.discovered)], ['Добавлено', count(run.assortment.added)],
      ['Отложено', count(run.assortment.deferred)],
    ])];
    if (run.error) fields.push(element('p', 'caption api-error', run.error));
    fields.push(run.stores.length ? tableView.view : element('p', 'caption', 'В записи нет статистики по магазинам.'));
    return fields;
  });
}

async function renderSync(target, signal) {
  const section = panel('История запусков', 'Журнал ядра · часовой пояс МСК', 'sync', disabledAction('Запустить синхронизацию'));
  const toolbar = filters();
  toolbar.classList.add('history-filters');
  const mode = selectFilter('Тип обновления', Object.entries(syncTypes), 'Все типы');
  const outcome = selectFilter('Результат', Object.entries(outcomes).map(([key, [label]]) => [key, label]), 'Все результаты');
  const from = inputControl('date');
  const to = inputControl('date');
  toolbar.append(mode.view, outcome.view, field('С даты', from), field('По дату', to));
  const listing = table(['ID', 'Дата', 'Тип', 'Длительность', 'Запросы', 'Результат', 'Журнал']);
  section.append(element('p', 'caption', 'Ручной запуск и настройка расписания недоступны в локальной сборке.'), toolbar);
  target.replaceChildren(section);
  const page = pagedView({
    listing, target: section, signal, resource: '/sync/runs', loadLabel: 'Загрузка журнала…',
    parameters: () => new URLSearchParams({ mode: mode.control.value, outcome: outcome.control.value, from: from.value, to: to.value }),
    render: run => [
      String(run.id), formatDate(run.startedAt), syncTypes[run.mode] ?? run.mode, duration(run.durationMs),
      count(run.requests), pill(...stateAppearance(run)), button('Открыть', () => showRun(run.id)),
    ],
  });
  toolbar.append(button('Сбросить фильтры', () => {
    mode.control.value = outcome.control.value = from.value = to.value = '';
    page.reset();
  }));
  toolbar.addEventListener('input', () => page.reset());
  const run = routeParams().get('run');
  if (run) showRun(run);
  await page.refresh();
}

async function renderHistory(target, signal) {
  const { writable } = await api('/catalog-facets', null, signal);
  if (signal.aborted) return;
  setMode(writable);
  const section = panel('Операции', 'Даты и время · МСК', 'clock');
  const toolbar = filters();
  toolbar.classList.add('history-filters');
  const from = inputControl('date');
  const to = inputControl('date');
  toolbar.append(field('С даты', from), field('По дату', to));
  const ledger = element('div', 'history-ledger');
  section.append(toolbar);
  target.replaceChildren(section);
  const page = pagedView({
    listing: { view: ledger, update: rows => ledger.replaceChildren(...rows) },
    target: section, signal, resource: '/history', loadLabel: 'Загрузка операций…',
    parameters: () => new URLSearchParams({ from: from.value, to: to.value }),
    render: operation => {
      const detail = element('details', 'operation-details');
      detail.append(element('summary', '', '№' + operation.id + ' · ' + formatDate(operation.happenedAt) + ' · ' +
        (operation.kind === 'product' ? 'Изменение товара' : 'Изменение видимости') + ' · ' + count(operation.changes.length)));
      const listing = table(['Товар или категория', 'Параметр', 'Было', 'Стало']);
      listing.update(operation.changes.map(change => {
        const name = change.productId ? sectionLink('products?' + new URLSearchParams({ q: change.productId, open: change.productId }),
          change.productName + ' · ID ' + change.productId) : change.category;
        const value = (actual, manual) => {
          if (typeof actual === 'boolean') return actual ? 'Скрыт' : 'Показывается';
          return textValue(actual) + (manual ? ' · вручную' : '');
        };
        return [name, editableFields[change.field] ?? 'Видимость',
          value(change.before, change.beforeManual), value(change.after, change.afterManual)];
      }));
      detail.append(listing.view);
      return detail;
    },
  });
  toolbar.append(button('Сбросить даты', () => { from.value = to.value = ''; page.reset(); }));
  for (const control of [from, to]) control.addEventListener('change', () => page.reset());
  await page.refresh();
}

function unavailable(title, subtitle, symbol, label) {
  return target => {
    const section = panel(title, subtitle, symbol);
    section.append(element('p', 'caption', 'Настройки доступа доступны после подключения серверной авторизации.'), disabledAction(label));
    target.replaceChildren(section);
  };
}

const routes = {
  dashboard: ['Дашборд', 'Каталог, магазины и состояние тестового снимка', renderDashboard],
  products: ['Товары', 'Каталог, цены и остатки по магазинам', renderProducts],
  'stop-list': ['Стоп-лист', 'Управление видимостью товаров', (target, signal) => renderProducts(target, signal, true)],
  sync: ['Синхронизация', 'Результаты обновлений и журнал ядра', renderSync],
  history: ['История изменений', 'Административные операции', renderHistory],
  settings: ['Настройки', 'Доступ и параметры панели', unavailable('Настройки', 'Управление параметрами', 'settings', 'Изменить настройки')],
};

const sidebar = byId('sidebar');
const menu = byId('menu-toggle');
const navLinks = [...sidebar.querySelectorAll('nav a')];
const setMode = writable => { byId('mode-label').textContent = writable ? 'Локальное управление' : 'Только чтение'; };
const routeParams = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  sidebar.classList.toggle('open', open);
}

async function showScreen(focus) {
  screenRequest?.abort();
  dialogRequest?.abort();
  if (dialog.open) dialog.close();
  const request = new AbortController();
  screenRequest = request;
  const name = location.hash.slice(1).split('?')[0];
  const key = Object.hasOwn(routes, name) ? name : 'dashboard';
  const [title, description, render] = routes[key];
  byId('page-title').textContent = title;
  byId('page-description').textContent = description;
  document.title = title + ' · SEVER VAPE';
  navLinks.forEach(link => {
    if (link.hash === '#' + key) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (focus) {
    setMenu(false);
    byId('page-title').tabIndex = -1;
    byId('page-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  loading(screen);
  try {
    await render(screen, request.signal);
    if (!request.signal.aborted) screen.removeAttribute('aria-busy');
  } catch (error) {
    if (!request.signal.aborted) loadError(screen, error, () => showScreen(false));
  }
}

document.querySelectorAll('[data-icon]').forEach(node => node.prepend(icon(node.dataset.icon)));
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
sidebar.addEventListener('click', event => { if (event.target.closest('a')) setMenu(false); });
document.addEventListener('click', event => {
  if (sidebar.classList.contains('open') && !sidebar.contains(event.target) && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && sidebar.classList.contains('open') && !dialog.open) {
    setMenu(false);
    menu.focus();
  }
});
dialog.addEventListener('close', () => { if (!dialog.open) dialogRequest?.abort(); });
byId('editor-close').addEventListener('click', () => dialog.close());
window.addEventListener('hashchange', () => showScreen(true));
showScreen(false);
