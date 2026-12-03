'use strict';

const icons = {
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff: '<path d="m3 3 18 18M10 6a9 9 0 0 1 2 0c6 0 10 6 10 6a16 16 0 0 1-3 3M6 7a17 17 0 0 0-4 5s4 6 10 6a12 12 0 0 0 4-1"/><path d="M10 10a3 3 0 0 0 4 4"/>',
  camera: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M8 6l2-3h4l2 3"/><circle cx="12" cy="13" r="3"/>',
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
const exactQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 20 });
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

const loginPage = document.body.classList.contains('login-page');
let profile;
const permitted = permission => profile?.permissions.includes(permission);
function redirectToLogin() {
  if (!loginPage) location.replace('/admin/login');
}

class ApiError extends Error {}

async function api(resource, query, signal, method = 'GET', body) {
  const suffix = query?.size ? '?' + query : '';
  const request = { signal, method, cache: 'no-store' };
  if (body !== undefined) {
    request.headers = { 'Content-Type': 'application/json' };
    request.body = JSON.stringify(body);
  }
  const response = await fetch('/api/admin/v1' + resource + suffix, request);
  if (response.status === 401 && resource !== '/auth/login') redirectToLogin();
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new ApiError(body.error || 'Не удалось получить данные (HTTP ' + response.status + ')');
    if (response.status === 429) {
      error.retryAt = body.retryAt;
      error.serverTime = body.serverTime;
    }
    throw error;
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

const confirmDialog = byId('confirmation');
let confirmResult;
let guardEditor;
let renderedHash = location.hash;
let editorScroll = 0;
let editorHash = location.hash;

function confirmAction(title, description, action, changes = []) {
  if (confirmDialog.open) return Promise.resolve(false);
  byId('confirm-title').textContent = title;
  byId('confirm-description').textContent = description;
  byId('confirm-accept').textContent = action;
  const preview = byId('confirm-preview');
  preview.replaceChildren(...changes.map(value => element('li', '', value)));
  preview.hidden = !changes.length;
  confirmDialog.showModal();
  byId('confirm-cancel').focus();
  return new Promise(resolve => { confirmResult = resolve; });
}

byId('confirm-cancel').addEventListener('click', () => confirmDialog.close('cancel'));
byId('confirm-accept').addEventListener('click', () => confirmDialog.close('accept'));
confirmDialog.addEventListener('cancel', event => { event.preventDefault(); confirmDialog.close('cancel'); });
confirmDialog.addEventListener('close', () => {
  confirmResult?.(confirmDialog.returnValue === 'accept');
  confirmResult = null;
});

function allowEditorClose(action) {
  return guardEditor?.() ? confirmAction('Закрыть без сохранения?',
    'Изменения в карточке будут потеряны.', action) : Promise.resolve(true);
}

function searchableFilter(label, all, changed) {
  const view = element('div', 'field search-select');
  const title = element('span', '', label);
  const popup = element('details');
  const summary = element('summary', '', all);
  const dropdown = element('div', 'search-options');
  const input = inputControl('search');
  input.placeholder = 'Найти';
  input.setAttribute('aria-label', 'Поиск · ' + label);
  const entries = element('div', 'search-list');
  dropdown.append(input, entries);
  popup.append(summary, dropdown);
  view.append(title, popup);
  let choices = [];
  let value = '';
  const normalize = term => term.toLocaleLowerCase('ru').replaceAll('ё', 'е');
  function render() {
    const term = normalize(input.value.trim());
    const filtered = choices.filter(choice => normalize(choice).includes(term));
    entries.replaceChildren(...['', ...filtered].map(choice => {
      const option = button(choice || all, () => {
        value = choice;
        summary.textContent = value || all;
        popup.open = false;
        summary.focus({ preventScroll: true });
        changed();
      });
      option.setAttribute('aria-pressed', String(choice === value));
      return option;
    }));
    if (!filtered.length && term) entries.append(element('p', 'caption', 'Совпадений нет'));
    summary.textContent = value || all;
  }
  input.addEventListener('input', render);
  popup.addEventListener('toggle', () => {
    if (popup.open) {
      input.value = '';
      render();
      input.focus({ preventScroll: true });
    }
  });
  popup.addEventListener('focusout', event => {
    if (event.relatedTarget && !popup.contains(event.relatedTarget)) popup.open = false;
  });
  popup.addEventListener('keydown', event => {
    if (event.key === 'Escape' && popup.open) { popup.open = false; summary.focus(); }
  });
  return { view, get value() { return value; }, setValues(values, selected = value) {
    choices = values;
    value = values.includes(selected) ? selected : '';
    render();
  } };
}

const calendarLocale = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });
const todayMoscow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const isoDate = date => date.toISOString().slice(0, 10);
const formatCalendarDate = iso => iso.split('-').reverse().join('.');

function dateFilter(label) {
  const view = element('div', 'calendar-field');
  const line = element('div', 'calendar-input');
  const input = inputControl('text');
  input.placeholder = 'ДД.ММ.ГГГГ';
  input.inputMode = 'text';
  input.maxLength = 10;
  const trigger = button('▦', () => {
    if (calendar.open) calendar.close();
    else {
      const date = new Date((value || todayMoscow.format(new Date())) + 'T00:00:00Z');
      month = date.getUTCMonth();
      year = date.getUTCFullYear();
      render();
      calendar.showModal();
    }
  });
  trigger.setAttribute('aria-label', 'Календарь · ' + label);
  trigger.setAttribute('aria-haspopup', 'dialog');
  const calendar = element('dialog', 'calendar-dialog');
  calendar.setAttribute('aria-label', label);
  const weekdays = element('div', 'calendar-grid');
  weekdays.append(...['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(day => element('span', '', day)));
  const days = element('div', 'calendar-grid');
  const monthSelect = selectControl(Array.from({ length: 12 }, (_, index) =>
    [String(index), calendarLocale.format(new Date(Date.UTC(2020, index, 1)))]));
  const yearSelect = selectControl(Array.from({ length: 201 }, (_, index) => [String(1900 + index), String(1900 + index)]));
  monthSelect.setAttribute('aria-label', 'Месяц');
  yearSelect.setAttribute('aria-label', 'Год');
  const head = element('div', 'calendar-head');
  const previous = button('‹', () => move(-1));
  previous.setAttribute('aria-label', 'Предыдущий месяц');
  const next = button('›', () => move(1));
  next.setAttribute('aria-label', 'Следующий месяц');
  head.append(previous, monthSelect, yearSelect, next);
  let value = '';
  let month, year;
  function move(delta) {
    const cursor = new Date(Date.UTC(year, month + delta, 1));
    year = cursor.getUTCFullYear();
    month = cursor.getUTCMonth();
    render();
  }
  function select(iso) {
    value = iso;
    input.value = iso ? formatCalendarDate(iso) : '';
    input.setCustomValidity('');
    if (calendar.open) calendar.close();
    view.dispatchEvent(new Event('datechange'));
  }
  function render() {
    monthSelect.value = String(month);
    yearSelect.value = String(year);
    previous.disabled = year === 1900 && month === 0;
    next.disabled = year === 2100 && month === 11;
    const start = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
    const size = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const today = todayMoscow.format(new Date());
    const cells = Array.from({ length: start }, () => element('span'));
    for (let day = 1; day <= size; day++) {
      const iso = isoDate(new Date(Date.UTC(year, month, day)));
      const control = button(String(day), () => select(iso));
      control.setAttribute('aria-label', formatCalendarDate(iso));
      control.setAttribute('aria-pressed', String(value === iso));
      if (today === iso) control.setAttribute('aria-current', 'date');
      cells.push(control);
    }
    days.replaceChildren(...cells);
  }
  monthSelect.addEventListener('change', () => { month = Number(monthSelect.value); render(); });
  yearSelect.addEventListener('change', () => { year = Number(yearSelect.value); render(); });
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('change', () => {
    const typed = input.value.trim();
    const iso = /^\d{2}\.\d{2}\.\d{4}$/.test(typed) ? typed.split('.').reverse().join('-') : '';
    const candidate = new Date(iso + 'T00:00:00Z');
    if (!typed || Number.isFinite(candidate.getTime()) && isoDate(candidate) === iso && +iso.slice(0, 4) >= 1900 && +iso.slice(0, 4) <= 2100) {
      select(iso);
    } else {
      input.setCustomValidity('Введите существующую дату в формате ДД.ММ.ГГГГ.');
      input.reportValidity();
    }
  });
  input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
  const actions = element('div', 'form-actions');
  actions.append(button('Сегодня', () => select(todayMoscow.format(new Date())), 'primary'),
    button('Очистить', () => select('')), button('Закрыть', () => calendar.close()));
  calendar.append(head, weekdays, days, actions);
  line.append(field(label, input), trigger);
  view.append(line, calendar);
  return { view, get value() { return value; }, clear() { value = ''; input.value = ''; input.setCustomValidity(''); } };
}

function openDetails(title, read, render) {
  guardEditor = null;
  if (!dialog.open) {
    editorScroll = window.scrollY;
    editorHash = location.hash;
  }
  details.scrollTop = 0;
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

function pagedView({ listing, target, parameters, resource, render, signal, loadLabel, onPage = () => {}, scrollToTable = false }) {
  const pager = element('div', 'pagination');
  const message = element('div', 'caption');
  const size = selectControl(options(['10', '25', '50', '100']),
    String(resource === '/products' ? profile?.productPageSize ?? 25 : 25));
  let page = 1;
  let active;
  let debounce;
  const moveToTable = () => { if (scrollToTable) listing.view.scrollIntoView({ block: 'start' }); };
  const previous = button('← Назад', () => { page--; moveToTable(); refresh(); });
  const next = button('Далее →', () => { page++; moveToTable(); refresh(); });
  previous.disabled = next.disabled = true;
  pager.append(message, field('На странице', size), previous, next);
  size.addEventListener('change', () => { moveToTable(); reset(); });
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

function stockPill(stock) {
  const [label,tone] = stock.status==='negative' ? ['Отрицательный остаток','warning'] : stockStatuses[stock.status];
  const known = stock.status==='available' && stock.quantity>0 || stock.status==='negative' && stock.quantity<0;
  const amount = known ? ' · ' + exactQuantity.format(stock.quantity).replace(/^-/, '−') + ' шт.' : '';
  return pill(label+amount,tone);
}

function stockTable(stores, item) {
  const names = new Map(stores.map(store => [store.id, store.name]));
  const list = element('ul', 'store-balances');
  for (const stock of item.stocks) {
    const row = element('li');
    row.append(element('span', '', names.get(stock.storeId) ?? stock.storeId), stockPill(stock));
    list.append(row);
  }
  return list;
}

function visibilityBadge(item) {
  if (item.individuallyHidden && item.categoryHidden) return pill('Скрыт отдельно и категорией', 'warning');
  if (item.categoryHidden) return pill('Скрыт категорией', 'warning');
  if (item.individuallyHidden) return pill('Скрыт отдельно', 'warning');
  return pill('Показывается', 'good');
}

function statusMessage() {
  const message = element('p', 'caption');
  message.setAttribute('role', 'status');
  return message;
}

function photoEditor(item, signal, onChanged) {
  const block = element('section', 'photo-editor');
  block.append(element('h3', '', 'Фотография коллекции'));
  const preview = element('img', 'catalog-photo');
  preview.alt = 'Фотография группы ' + item.name;
  const message = statusMessage();
  const file = formControl('input');
  const camera = formControl('input');
  let draft;
  let previewUrl;
  let busy = false;

  function render(note = '') {
    const saved = item.photoUrl;
    preview.hidden = !(previewUrl || saved);
    if (!preview.hidden) preview.src = previewUrl || saved;
    else preview.removeAttribute('src');
    message.textContent = note || (draft ? 'Предпросмотр. Нажмите «Сохранить фото».' : saved ? '' : 'Фото пока нет.');
    commit.disabled = busy || !draft;
    clear.disabled = busy || !draft;
    remove.disabled = busy || !saved;
    pick.disabled = take.disabled = busy;
  }
  function releaseDraft() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    draft = previewUrl = undefined;
  }
  for (const control of [file, camera]) {
    control.type = 'file';
    control.accept = 'image/jpeg,image/png,image/webp';
    control.hidden = true;
    control.addEventListener('change', () => {
      const selection = control.files[0];
      control.value = '';
      if (!selection || busy) return;
      if (selection.size > 8 * 1024 * 1024 || !control.accept.split(',').includes(selection.type)) {
        render('Выберите JPEG, PNG или WebP до 8 МБ.');
        return;
      }
      releaseDraft();
      draft = selection;
      previewUrl = URL.createObjectURL(selection);
      render();
    });
  }
  camera.setAttribute('capture', 'environment');
  const pick = button('Выбрать файл', () => file.click());
  const take = button('Сделать фото', () => camera.click());
  const commit = button('Сохранить фото', () => mutate('PUT'), 'primary');
  const clear = button('Отменить выбор', () => { releaseDraft(); render(); });
  const remove = button('Удалить фото', async () => {
    if (await confirmAction('Удалить фотографию группы?', 'Фото будет удалено у всей группы «' + item.name + '».', 'Удалить фото')) {
      mutate('DELETE');
    }
  });
  async function mutate(method) {
    if (busy) return;
    busy = true;
    render('Сохранение…');
    try {
      const headers = { 'X-Catalog-Version': item.version };
      if (method === 'PUT') headers['Content-Type'] = draft.type;
      const response = await fetch('/api/admin/v1/photo-groups/' + encodeURIComponent(item.id) + '/photo', {
        headers, signal, method, body: method === 'PUT' ? draft : undefined,
      });
      if (response.status === 401) redirectToLogin();
      const result = await response.json();
      if (!response.ok) throw new ApiError(result.error || 'Не удалось сохранить фото.');
      if (signal.aborted) return;
      item.version = result.version;
      item.photoUrl = result.photoUrl;
      releaseDraft();
      const note = result.changed ? 'Сохранено · операция №' + result.operationId : 'Изменений нет.';
      render(note);
      if (result.changed) onChanged(note);
    } catch (error) {
      if (!signal.aborted) render(error.message || 'Ошибка сохранения фото.');
    } finally {
      busy = false;
      for (const control of [pick, take]) control.disabled = false;
      commit.disabled = clear.disabled = !draft;
      remove.disabled = !item.photoUrl;
    }
  }
  signal.addEventListener('abort', releaseDraft, { once: true });
  const actions = element('div', 'row-actions');
  actions.append(pick, take, commit, clear, remove);
  block.append(preview, actions, message, file, camera);
  render();
  return { view: block, hasDraft: () => Boolean(draft) || busy };
}

function showProduct(id, stores, facets, onChanged) {
  dialog.classList.add('product-editor');
  dialog.classList.remove('sync-report');
  const resource = '/products/' + encodeURIComponent(id);
  openDetails('Карточка товара · ' + id, signal => api(resource, null, signal), (item, signal) => {
    const visibilityState = visibilityBadge(item);
    visibilityState.dataset.visibility = '';
    const values = stats([
      ['Исходное название Saby', textValue(item.sourceName)], ['Цена', item.price == null ? '—' : money.format(item.price)],
      ['Статус цены', pricePill(item)], ['Подтверждение цены · МСК', formatDate(item.priceConfirmedAt)],
      ['Видимость', visibilityState],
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
      guardEditor = () => edits.some(({ key, input, reset }) => reset.checked || input.value.trim() !== (item[key] ?? ''));
      const message = statusMessage();
      async function submit(endpoint, method, payload, update) {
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
          if (update) {
            item.version = response.version;
            update();
            message.textContent = 'Сохранено · операция №' + response.operationId;
          } else dialog.close();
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
        const changes = Object.fromEntries(changed.map(({ key, input }) => [key, input.value.trim()]));
        const payload = { changes };
        if (cleared.length) payload.reset = cleared.map(({ key }) => key);
        submit(resource, 'PATCH', payload);
      }, 'primary');
      const overridden = edits.filter(({ key }) => Object.hasOwn(item.overrides, key));
      const resetAll = button('Сбросить все поля', async () => {
        if (await confirmAction('Сбросить все ручные правки?', 'В карточке восстановятся значения каталога.',
          'Сбросить все поля', overridden.map(({ key, label }) => label + ' · ' +
            textValue(item[key]) + ' → ' + textValue(item.base[key])))) submit(resource, 'PATCH', { reset: 'all' });
      });
      resetAll.disabled = !overridden.length;
      const visibilityLabel = () => item.individuallyHidden ? 'Восстановить товар' : 'Скрыть товар';
      const visibility = button(visibilityLabel(), () => {
        const hidden = !item.individuallyHidden;
        submit('/visibility', 'POST', { target: 'products', ids: [id], hidden }, () => {
          item.individuallyHidden = hidden;
          const previous = values.querySelector('.pill[data-visibility]');
          const badge = visibilityBadge(item);
          badge.dataset.visibility = '';
          previous.replaceWith(badge);
          visibility.textContent = visibilityLabel();
        });
      });
      const reload = button('Обновить', async () => {
        if (await allowEditorClose('Обновить')) showProduct(id, stores, facets, onChanged);
      });
      editorActions.append(message, save, resetAll);
      if (item.canHide) editorActions.append(visibility);
      editorActions.append(reload);
      editorActions.hidden = false;
      result.push(grid);
    } else {
      result.push(stats(Object.entries(editableFields).map(([key, label]) => [label, textValue(item[key])])),
        disabledAction('Редактировать товар'));
    }
    result.push(element('h3', '', 'Наличие по магазинам'), stockTable(stores, item));
    return result;
  });
}

function taxonomyFilters(toolbar, facets, categoryControl, changed) {
  const brand = searchableFilter('Бренд', 'Все бренды', () => { cascade(); changed(); });
  const series = searchableFilter('Линейка или серия', 'Все линейки', () => changed());
  toolbar.append(brand.view, series.view);
  function cascade(brandValue = brand.value, lineValue = series.value) {
    const category = categoryControl.value;
    const matches = facets.combinations.filter(entry => entry.category === category);
    const matchingBrands = new Set(matches.map(entry => entry.brand));
    const brands = facets.brands.filter(value => matchingBrands.has(value));
    brand.setValues(brands, brandValue);
    brand.view.hidden = !category || !brands.length;
    const selectedBrand = matches.filter(entry => entry.brand === brand.value);
    const matchingLines = new Set(selectedBrand.map(entry => entry.line));
    const lines = facets.lines.filter(value => matchingLines.has(value));
    const meaningful = Boolean(brand.value && (lines.length > 1 || lines.length === 1 && matchingLines.has(null)));
    series.view.hidden = !meaningful;
    series.setValues(meaningful ? lines : [], lineValue);
  }
  return { brand, series, cascade };
}

async function renderProducts(target, signal, stop = false) {
  const [facets, { items: stores }] = await Promise.all([api('/catalog-facets', null, signal), api('/stores', null, signal)]);
  if (signal.aborted) return;
  const section = panel(stop ? 'Стоп-лист товаров' : 'Карточки товаров',
    stop ? 'Индивидуально скрытые товары и категории' : 'Товары и наличие в магазинах', stop ? 'ban' : 'list');
  section.classList.add('products-panel');
  const params = routeParams();
  const toolbar = element('div', 'filters product-filters');
  const search = inputControl('search', params.get('q') ?? '');
  search.placeholder = 'ID или название';
  search.maxLength = 200;
  const visibilityOptions = stop
    ? [['hidden', 'Все скрытые'], ['individual', 'Индивидуально'], ['category', 'Категорией'], ['both', 'По обеим причинам'], ['', 'Все товары для добавления']]
    : [['', 'Все товары'], ['visible', 'Показываются'], ['hidden', 'Скрыты']];
  const definitions = [
    ['store', 'Магазин', stores.map(store => [store.id, store.name]), 'Все магазины'],
    ['availability', 'Наличие', [['available', 'В наличии'], ['unavailable', 'Нет в наличии'], ['unknown', 'Нет данных'], ['negative', 'Отрицательный остаток']], 'Любое'],
    ['priceStatus', 'Статус цены', [...Object.entries(priceStatuses).map(([id, [label]]) => [id, label]), ['error', 'Ошибка цены'], ['attention', 'Требует внимания']], 'Любой'],
    ['visibility', 'Видимость', visibilityOptions, null],
    ['category', 'Категория', options(facets.categories), 'Все категории'],
  ];
  const searchField = field('Поиск', search);
  searchField.classList.add('general-search');
  toolbar.append(searchField);
  const controls = new Map(definitions.map(([key, label, choices, all]) => {
    const initial = params.get(key) ?? (key === 'visibility' && stop ? 'hidden' : '');
    if (all === null) {
      const control = selectControl(choices, initial === 'all' ? '' : initial);
      if (control.selectedIndex < 0) control.value = stop ? 'hidden' : '';
      toolbar.append(field(label, control));
      return [key, control];
    }
    const input = selectFilter(label, choices, all, initial);
    toolbar.append(input.view);
    return [key, input.control];
  }));
  const { brand, series, cascade } = taxonomyFilters(toolbar, facets, controls.get('category'), () => page.reset());
  cascade(params.get('brand'), params.get('line'));
  toolbar.append(button('Сбросить фильтры', () => {
    search.value = '';
    for (const [key, control] of controls) control.value = key === 'visibility' && stop ? 'hidden' : '';
    cascade();
    page.reset();
  }));
  const headers = ['ID', 'Исходное название Saby', 'Название', 'Категория', 'Цена', 'Наличие', 'Действие'];
  const selected = new Set();
  const selectedCategories = new Set();
  const rowChecks = [];
  const categoryChoices = new Map();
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
    for (const { action } of categoryChoices.values()) action.disabled = saving || !loaded;
  };
  all.addEventListener('change', () => {
    selected.clear();
    for (const control of rowChecks) {
      control.checked = all.checked;
      if (all.checked) selected.add(control.value);
    }
    applySelection();
  });
  function showCategoryState() {
    for (const [category, { badge, action }] of categoryChoices) {
      const hidden = facets.hiddenCategories.includes(category);
      badge.textContent = hidden ? 'Скрыта' : 'Показывается';
      badge.className = 'pill ' + (hidden ? 'warning' : 'good');
      action.textContent = hidden ? 'Восстановить' : 'Скрыть';
      action.setAttribute('aria-label', action.textContent + ' категорию ' + category);
    }
  }
  async function changeVisibility(kind, selection, hidden) {
    if (saving || !selection.size) return;
    const ids = [...selection];
    saving = true;
    applySelection();
    const noun = kind === 'products' ? (ids.length === 1 ? 'товар' : 'товары') : (ids.length === 1 ? 'категорию' : 'категории');
    const confirmed = !hidden || await confirmAction('Скрыть ' + noun + '?',
      kind === 'products' ? 'Товаров: ' + count(ids.length) : ids.join(' · '), 'Скрыть ' + noun);
    if (!confirmed || signal.aborted) {
      saving = false;
      applySelection();
      return;
    }
    applySelection();
    try {
      const response = await api('/visibility', null, signal, 'POST', { version, target: kind, ids, hidden });
      if (signal.aborted) return;
      if (kind === 'categories') {
        const updated = new Set(facets.hiddenCategories);
        for (const category of ids) {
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
      const label = element('label', 'selection-toggle');
      label.append(control, element('span', '', category));
      const badge = pill('', 'good');
      const action = button('', () => changeVisibility('categories', new Set([category]), !facets.hiddenCategories.includes(category)));
      const entry = element('div', 'stop-choice');
      const state = element('div', 'category-state');
      state.append(badge, action);
      entry.append(label, state);
      choices.append(entry);
      categoryChoices.set(category, { badge, action });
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
    listing, target: section, signal, resource: '/products', loadLabel: 'Загрузка товаров…', scrollToTable: true,
    parameters: () => new URLSearchParams([['q', search.value], ['brand', brand.value], ['line', series.value],
      ...[...controls].map(([key, control]) => [key, control.value])]),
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
      if (item.hidden) name.append(visibilityBadge(item));
      const balance = element('span', 'product-name');
      const status = item.storeStock?.status ?? item.availability;
      if (status !== 'unavailable' || !item.hasNegativeStock) balance.append(item.storeStock ? stockPill(item.storeStock) : pill(...stockStatuses[status]));
      for (const stock of item.negativeStocks ?? []) {
        const warning = stockPill(stock);
        warning.title = stores.find(store=>store.id===stock.storeId)?.name ?? stock.storeId;
        balance.append(warning);
      }
      const cells = [item.id, textValue(item.sourceName), name, textValue(item.category), price, balance, action];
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
  for (const [key, control] of controls) control.addEventListener('change', () => {
    if (key === 'category') cascade();
    page.reset();
  });
  const opened = params.get('open');
  if (opened) openItem(opened);
  await page.refresh();
}
function showPhotoGroup(id, onChanged) {
  dialog.classList.remove('sync-report');
  dialog.classList.add('product-editor');
  openDetails('Фотография группы', signal => api('/photo-groups/' + encodeURIComponent(id), null, signal), (item, signal) => {
    byId('editor-title').textContent = item.name;
    const caption = element('p', 'caption', item.category + ' · Позиций: ' + count(item.count));
    if (item.identityConflict) return [caption, element('p', 'caption api-error', 'Состав группы изменился. Для фотографии требуется сверка привязки.')];
    if (!item.writable) return [caption, disabledAction('Изменить фото')];
    const editor = photoEditor(item, signal, onChanged);
    guardEditor = editor.hasDraft;
    return [caption, editor.view];
  });
}

async function renderPhotoGroups(target, signal) {
  const facets = await api('/photo-group-facets', null, signal);
  if (signal.aborted) return;
  const section = panel('Фотографии коллекций', 'Одна фотография для всех позиций группы', 'camera');
  section.classList.add('products-panel', 'photos-panel');
  const toolbar = element('div', 'filters product-filters');
  const search = inputControl('search');
  search.placeholder = 'Название товарной группы';
  search.maxLength = 200;
  const searchField = field('Поиск по группам', search);
  searchField.classList.add('general-search');
  const category = selectFilter('Категория', options(facets.categories), 'Все категории');
  const state = selectFilter('Фото', [['with', 'С фотографией'], ['without', 'Без фотографии']], 'Все группы');
  toolbar.append(searchField, category.view, state.view);
  const { brand, series, cascade } = taxonomyFilters(toolbar, facets, category.control, () => page.reset());
  cascade();
  toolbar.append(button('Сбросить фильтры', () => {
    search.value = category.control.value = state.control.value = '';
    cascade();
    page.reset();
  }));
  const listing = table(['Группа', 'Позиций', 'Фотография', 'Действие']);
  section.append(toolbar);
  target.replaceChildren(section);
  const page = pagedView({
    listing, target: section, signal, resource: '/photo-groups', scrollToTable: true,
    loadLabel: 'Загрузка групп…',
    parameters: () => new URLSearchParams({
      q: search.value, category: category.control.value, state: state.control.value, brand: brand.value, line: series.value,
    }),
    render: group => {
      const title = element('div', 'product-name');
      title.append(element('strong', '', group.name), element('span', 'caption', group.category));
      let thumbnail = element('span', 'caption', group.identityConflict ? 'Требуется сверка' : 'Нет фото');
      if (group.photoUrl) {
        thumbnail = element('img', 'group-thumbnail');
        thumbnail.src = group.photoUrl;
        thumbnail.alt = group.name;
        thumbnail.loading = 'lazy';
      }
      const action = button(group.photoUrl ? 'Управлять фото' : 'Добавить фото', () => showPhotoGroup(group.id, () => page.refresh()));
      action.disabled = !facets.writable || group.identityConflict;
      action.setAttribute('aria-label', action.textContent + ' · ' + group.name);
      return [title, count(group.count), thumbnail, action];
    },
  });
  search.addEventListener('input', () => page.reset(true));
  category.control.addEventListener('change', () => { cascade(); page.reset(); });
  state.control.addEventListener('change', () => page.reset());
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
      ...(run.mainRequests == null ? [] : [
        ['Запросы основного этапа', count(run.mainRequests)], ['Ошибки HTTP и сети основного этапа', count(run.mainRequestErrors)],
      ]),
      ...(run.recovery ? [
        ['Запросы восстановления', count(run.recovery.requests)], ['Ошибки HTTP и сети восстановления', count(run.recovery.requestErrors)],
        ['Восстановлено позиций', count(run.recovery.recovered)], ['Без подтверждения', count(run.recovery.unconfirmed)],
        ['Длительность восстановления', duration(run.recovery.elapsedMs)],
      ] : []),
    ])];
    if (run.error) fields.push(element('p', 'caption api-error', run.error));
    fields.push(run.stores.length ? tableView.view : element('p', 'caption', 'В записи нет статистики по магазинам.'));
    return fields;
  });
}

async function renderSync(target, signal) {
  const section = panel('История запусков', 'Журнал ядра · часовой пояс МСК', 'sync');
  if (permitted('sync.run')) {
    if (profile.syncAvailable) {
      const controls = element('div', 'row-actions');
      const status = statusMessage();
      for (const [mode, label] of Object.entries(syncTypes)) {
        const action = button(mode === 'stock' ? 'Обновить остатки' : 'Запустить полное обновление', async () => {
          if (!await confirmAction('Запустить синхронизацию?', label, 'Запустить')) return;
          action.disabled = true;
          try {
            await api('/sync/start', null, signal, 'POST', { mode });
            status.textContent = 'Запуск принят. Результат появится в журнале.';
            await page.refresh();
          } catch (error) { status.textContent = error.message; }
          finally { action.disabled = false; }
        });
        controls.append(action);
      }
      section.append(controls, status);
    } else section.append(disabledAction('Запустить синхронизацию'));
  }
  const toolbar = filters();
  toolbar.classList.add('history-filters');
  const mode = selectFilter('Тип обновления', Object.entries(syncTypes), 'Все типы');
  const outcome = selectFilter('Результат', Object.entries(outcomes).map(([key, [label]]) => [key, label]), 'Все результаты');
  const from = dateFilter('С даты');
  const to = dateFilter('По дату');
  toolbar.append(mode.view, outcome.view, from.view, to.view);
  const listing = table(['ID', 'Дата', 'Тип', 'Длительность', 'Запросы', 'Результат', 'Журнал']);
  section.append(toolbar);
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
    mode.control.value = outcome.control.value = '';
    from.clear();
    to.clear();
    page.reset();
  }));
  for (const control of [mode.control, outcome.control]) control.addEventListener('change', () => page.reset());
  toolbar.addEventListener('datechange', () => page.reset(), true);
  const run = routeParams().get('run');
  if (run) showRun(run);
  await page.refresh();
}

async function renderHistory(target, signal) {
  const section = panel('Операции', 'Даты и время · МСК', 'clock');
  const toolbar = filters();
  toolbar.classList.add('history-filters');
  const from = dateFilter('С даты');
  const to = dateFilter('По дату');
  toolbar.append(from.view, to.view);
  const ledger = element('div', 'history-ledger');
  section.append(toolbar);
  target.replaceChildren(section);
  const page = pagedView({
    listing: { view: ledger, update: rows => ledger.replaceChildren(...rows) },
    target: section, signal, resource: '/history', loadLabel: 'Загрузка операций…',
    parameters: () => new URLSearchParams({ from: from.value, to: to.value }),
    render: operation => {
      const detail = element('details', 'operation-details');
      const ids = new Set(operation.changes.map(change => change.productId).filter(Boolean));
      const single = ids.size === 1 && operation.changes.every(change => change.productId);
      const first = operation.changes[0];
      const photoAction = change => !change.after ? 'Фото удалено' : change.before ? 'Фото заменено' : 'Фото загружено';
      const title = operation.kind === 'photo' ? operation.changes.length === 1
        ? photoAction(first) + ' · ' + (first.groupName ?? first.productName) : 'Фотографии групп'
        : first.action ? first.action + (first.accountName ? ' · ' + first.accountName : '')
        : single ? first.productName + ' · ID ' + first.productId : 'Изменение видимости';
      const summary = element('summary', '', title +
        ' · ' + formatDate(operation.happenedAt) + ' · ' + (operation.actor?.displayName ?? 'Локальное управление') +
        ' · ' + count(operation.changes.length) + ' изм.');
      detail.append(summary);
      const itemLink = change => sectionLink('products?' + new URLSearchParams({ q: change.productId, open: change.productId }),
        (change.productName ? change.productName + ' · ' : '') + 'ID ' + change.productId);
      const headers = single || !first.accountName && first.action ? ['Параметр', 'Было', 'Стало'] : ['Товар или категория', 'Параметр', 'Было', 'Стало'];
      const listing = table(headers);
      const meta = element('div', 'operation-meta');
      meta.append(element('span', 'caption', 'Операция №' + operation.id));
      if (single) {
        const link = itemLink(first);
        link.textContent = 'Открыть карточку';
        meta.append(link);
      }
      detail.append(meta);
      listing.update(operation.changes.map(change => {
        const value = (actual, manual) => {
          if (typeof actual === 'boolean') return actual ? 'Скрыт' : 'Показывается';
          if (change.field === 'photo') return actual ? 'Есть фото' : 'Нет фото';
          return textValue(actual) + (manual ? ' · вручную' : '');
        };
        const label = editableFields[change.field] ?? (change.field === 'photo' ? photoAction(change) : change.action ? change.field : 'Видимость');
        const reset = change.beforeManual === true && change.afterManual === false;
        const fields = [reset ? label + ' · Сброс' : label,
          value(change.before, change.beforeManual), value(change.after, change.afterManual)];
        if (headers.length === 4) fields.unshift(change.productId ? itemLink(change) : change.groupName ?? change.category ?? change.accountName ?? '—');
        return fields;
      }));
      const results = element('div', 'operation-scroll');
      results.append(listing.view);
      detail.append(results);
      const affectedLists = element('div', 'operation-scroll');
      for (const change of operation.changes) {
        const products = change.affectedProducts ?? change.productIds?.map(productId => ({ productId }));
        if (!products?.length) continue;
        const affected = element('details', 'operation-affected');
        affected.append(element('summary', '', (change.category ?? change.groupName) + ' · Товаров ' + count(products.length)));
        affected.addEventListener('toggle', () => {
          if (!affected.open || affected.childElementCount > 1) return;
          const links = element('ul', 'operation-values');
          for (const product of products) {
            const row = element('li');
            row.append(itemLink(product));
            links.append(row);
          }
          affected.append(links);
        });
        affectedLists.append(affected);
      }
      if (affectedLists.childElementCount) detail.append(affectedLists);
      return detail;
    },
  });
  toolbar.append(button('Сбросить даты', () => { from.clear(); to.clear(); page.reset(); }));
  toolbar.addEventListener('datechange', () => page.reset(), true);
  await page.refresh();
}

function submitButton(label) {
  const submit = element('button', 'primary', label);
  submit.type = 'submit';
  return submit;
}

function configurePasswordToggle(input, toggle) {
  function render() {
    const visible = input.type === 'text';
    const label = visible ? 'Скрыть пароль' : 'Показать пароль';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.title = label;
    toggle.replaceChildren(icon(visible ? 'eyeOff' : 'eye'));
  }
  toggle.setAttribute('aria-controls', input.id);
  toggle.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    render();
  });
  render();
}

function passwordInput(autocomplete) {
  const input = inputControl('password');
  input.required = true;
  input.autocomplete = autocomplete;
  input.maxLength = 512;
  if (autocomplete === 'new-password') {
    const minimum = profile.credentialMinLength;
    input.minLength = minimum;
    input.addEventListener('input', () => input.setCustomValidity(!input.value ||
      [...input.value].length >= minimum && new TextEncoder().encode(input.value).length <= 512
      ? '' : 'Введите не менее ' + minimum + ' символов. Максимум — 512 байт.'));
  }
  return input;
}

function passwordField(label, input) {
  const row = element('div', 'password-entry');
  const toggle = element('button', 'secondary password-toggle');
  toggle.type = 'button';
  configurePasswordToggle(input, toggle);
  row.append(field(label, input), toggle);
  return row;
}

function submitForm(form, submit, message, work) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.textContent = '';
    try { await work(); }
    catch (error) {
      if (error.name !== 'AbortError') message.textContent = error.message || 'Не удалось сохранить изменения.';
    } finally { submit.disabled = false; }
  });
}

function changeOwnPassword() {
  openDetails('Смена пароля', async () => ({}), (_, signal) => {
    const current = passwordInput('current-password');
    const next = passwordInput('new-password');
    const repeated = passwordInput('new-password');
    const form = element('form', 'account-form');
    const message = statusMessage();
    const submit = submitButton('Сменить пароль');
    form.append(passwordField('Текущий пароль', current), passwordField('Новый пароль', next), passwordField('Повторите пароль', repeated), message, submit);
    submitForm(form, submit, message, async () => {
      if (next.value !== repeated.value) throw new ApiError('Новые пароли не совпадают.');
      await api('/auth/password', null, signal, 'POST', { currentPassword: current.value, password: next.value });
      redirectToLogin();
    });
    return [element('p', 'caption', 'После смены пароля войдите снова.'), form];
  });
}

function renderProfile(user) {
  profile = user;
  byId('profile-avatar').textContent = [...user.displayName][0].toLocaleUpperCase('ru');
  byId('profile-name').textContent = user.displayName;
  byId('profile-role').textContent = user.role.name;
  byId('profile').hidden = false;
  byId('profile-menu').replaceChildren(
    button('Изменить имя', () => {
      byId('profile').open = false;
      showRenameDialog(user, '/auth/profile', () => {
        if (location.hash === '#settings') showScreen(false);
      });
    }),
    button('Сменить пароль', () => { byId('profile').open = false; changeOwnPassword(); }),
    button('Выйти', async () => {
      const accountMenu = byId('profile-menu');
      const status = statusMessage();
      accountMenu.append(status);
      try {
        await api('/auth/logout', null, undefined, 'POST', {});
        redirectToLogin();
      } catch (error) { status.textContent = error.message; }
    }),
  );
}

async function renderLoginMark() {
  const original = document.querySelector('.brand img');
  if (!original) return;
  await original.decode();
  const canvas = element('canvas');
  // Crop the approved artwork at the same relative bounds, above the wordmark.
  const scale = original.naturalWidth / 448;
  canvas.width = Math.round(288 * scale);
  canvas.height = Math.round(133 * scale);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Графический знак SEVER VAPE');
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(original, 80 * scale, 12 * scale, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const peak = Math.max(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]);
    // Recover the luminous symbol from the black matte while retaining its antialiased glow.
    pixels.data[i + 3] = peak <= 7 ? 0 : peak;
    if (peak <= 7) continue;
    for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] *= 255 / peak;
  }
  context.putImageData(pixels, 0, 0);
  byId('login-brand').append(canvas);
}

function initLogin() {
  renderLoginMark().catch(() => {});
  const form = byId('login-form');
  const login = byId('login-name');
  const password = byId('login-password');
  configurePasswordToggle(password, byId('password-visibility'));
  const message = byId('login-message');
  const countdown = byId('login-countdown');
  const retry = byId('login-retry');
  const submit = form.querySelector('button[type=submit]');
  let deadline = 0;
  let timer;
  let busy = false;

  function tick() {
    clearTimeout(timer);
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    countdown.hidden = retry.hidden = seconds === 0;
    submit.disabled = busy || seconds > 0;
    if (seconds > 0) {
      countdown.textContent = 'Повторить через ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      timer = setTimeout(tick, 1000);
    }
  }

  login.addEventListener('input', () => {
    deadline = 0;
    message.hidden = true;
    tick();
  });
  retry.addEventListener('click', () => {
    deadline = 0;
    tick();
    form.requestSubmit(submit);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    busy = submit.disabled = true;
    message.hidden = true;
    const attempted = login.value;
    try {
      await api('/auth/login', null, undefined, 'POST', {
        login: attempted, password: password.value, remember: byId('login-remember').checked,
      });
      password.value = '';
      location.replace('/admin/');
    } catch (error) {
      message.textContent = error.message || 'Не удалось войти.';
      message.hidden = false;
      if (attempted === login.value && Number.isFinite(error.retryAt) && Number.isFinite(error.serverTime)) {
        deadline = performance.now() + Math.max(0, error.retryAt - error.serverTime);
      }
    } finally { busy = false; tick(); }
  });
  login.focus();
}

function nameInput(value = '') {
  const name = inputControl('text', value);
  name.required = true;
  name.maxLength = 100;
  return name;
}

function showRenameDialog(user, route, onSaved) {
  openDetails('Изменить имя', async () => user, (account, signal) => {
    const form = element('form', 'account-form');
    const name = nameInput(account.displayName);
    const message = statusMessage();
    const submit = submitButton('Сохранить имя');
    form.append(field('Отображаемое имя', name), message, submit);
    submitForm(form, submit, message, async () => {
      const updated = await api(route, null, signal, 'PATCH', { displayName: name.value });
      if (user.id === profile.id) renderProfile({ ...profile, displayName: updated.displayName });
      dialog.close();
      await onSaved?.();
    });
    return [form];
  });
}

async function renderAccounts(target, signal) {
  const section = panel('Аккаунты админ-панели', 'Доступ к каталогу и системным функциям', 'settings');
  const status = statusMessage();
  const content = element('div');
  section.append(status, content);
  target.append(section);
  const accountRoute = id => '/accounts/' + id;
  let lockTimer;
  signal.addEventListener('abort', () => clearTimeout(lockTimer), { once: true });

  async function populate() {
    const { users, roles, serverTime } = await api('/accounts', null, signal);
    if (signal.aborted) return;
    clearTimeout(lockTimer);
    const deadlines = users.map(user => user.lockedUntil).filter(deadline => deadline > serverTime);
    if (deadlines.length) lockTimer = setTimeout(() => populate().catch(error => {
      if (!signal.aborted) status.textContent = error.message;
    }), Math.min(...deadlines) - serverTime + 250);
    const choices = roles.map(role => [role.id, role.name]);
    const listing = element('div', 'account-list');
    for (const user of users) {
      const card = element('article', 'account-card');
      const title = element('div', 'account-title');
      title.append(element('strong', '', user.displayName), element('span', 'caption account-login', user.login));
      const access = element('div', 'account-access');
      access.append(user.enabled ? pill('Включён', 'good') : pill('Отключён', 'warning'));
      if (user.lockedUntil) {
        access.append(pill('Вход заблокирован', 'warning'),
          element('span', 'caption', 'До ' + formatDate(new Date(user.lockedUntil).toISOString()) + ' МСК'));
      }
      const role = selectControl(choices, user.role.id);
      role.setAttribute('aria-label', 'Роль · ' + user.login);
      role.addEventListener('change', async () => {
        const chosen = role.value;
        role.value = user.role.id;
        if (!await confirmAction('Изменить роль?', user.displayName + ' · ' + user.role.name +
          ' → ' + roles.find(item => item.id === chosen).name + '. Текущие сессии завершатся.', 'Изменить роль')) return;
        await update(user, { roleId: chosen });
      });
      const roleRow = field('Роль', role);
      roleRow.classList.add('account-role');
      const controls = element('div', 'row-actions account-actions');
      controls.append(button('Изменить имя', () => showRenameDialog(user, accountRoute(user.id), async () => {
        status.textContent = 'Имя сохранено.';
        await populate();
      })));
      if (user.id !== profile.id) controls.append(button('Сбросить пароль', () => openDetails('Сброс пароля', async () => user, (account, dialogSignal) => {
        const form = element('form', 'account-form');
        const password = passwordInput('new-password');
        const submit = submitButton('Сбросить пароль');
        const message = statusMessage();
        form.append(element('p', 'caption', account.displayName + ' · Текущие сессии завершатся.'),
          passwordField('Новый пароль', password), message, submit);
        submitForm(form, submit, message, async () => {
          if (!await confirmAction('Сбросить пароль?', account.displayName, 'Сбросить пароль')) return;
          await api(accountRoute(account.id), null, dialogSignal, 'PATCH', { password: password.value });
          dialog.close();
          await refreshAfter(account.id);
        });
        return [form];
      })));
      controls.append(button(user.enabled ? 'Отключить' : 'Восстановить', async () => {
        const label = user.enabled ? 'Отключить доступ' : 'Восстановить доступ';
        if (await confirmAction(label + '?', user.displayName, label)) await update(user, { enabled: !user.enabled });
      }));
      if (user.lockedUntil) controls.append(button('Снять блокировку входа', async () => {
        if (!await confirmAction('Снять блокировку входа?', user.displayName, 'Снять блокировку')) return;
        try {
          const result = await api(accountRoute(user.id) + '/unlock', null, signal, 'POST');
          status.textContent = result.unlocked ? 'Блокировка входа снята.' : 'Блокировка входа уже завершилась.';
          await populate();
        } catch (error) { status.textContent = error.message; }
      }));
      const dates = element('dl', 'account-dates');
      for (const [label, value] of [['Дата создания', user.createdAt], ['Последний вход', user.lastLoginAt]]) {
        const item = element('div');
        item.append(element('dt', 'caption', label), element('dd', '', formatDate(value)));
        dates.append(item);
      }
      card.append(title, access, roleRow, dates, controls);
      listing.append(card);
    }
    const actions = element('div', 'row-actions');
    actions.append(button('Создать аккаунт', () => openDetails('Создать аккаунт', async () => ({}), (_, dialogSignal) => {
      const form = element('form', 'account-form');
      const name = nameInput();
      const login = inputControl('text');
      login.required = true;
      login.maxLength = 64;
      login.autocomplete = 'off';
      login.pattern = '[A-Za-z0-9][A-Za-z0-9._\\-]{2,63}';
      const hint = element('p', 'caption', 'От 3 до 64 символов. Латинские буквы, цифры, точка, дефис или подчёркивание. Первый символ — буква или цифра.');
      hint.id = login.id + '-hint';
      login.setAttribute('aria-describedby', hint.id);
      const role = selectControl(choices, 'operator');
      if (role.selectedIndex < 0) role.selectedIndex = 0;
      const password = passwordInput('new-password');
      const message = statusMessage();
      const submit = submitButton('Создать');
      form.append(field('Отображаемое имя', name), field('Логин', login), hint, field('Роль', role),
        passwordField('Пароль', password), message, submit);
      submitForm(form, submit, message, async () => {
        await api('/accounts', null, dialogSignal, 'POST', { displayName: name.value, login: login.value, roleId: role.value, password: password.value });
        dialog.close();
        status.textContent = 'Аккаунт создан.';
        await populate();
      });
      return [form];
    }), 'primary'), button('Обновить список', () => populate().catch(error => { status.textContent = error.message; })));
    content.replaceChildren(actions, listing);
  }

  async function refreshAfter(id) {
    if (id === profile.id) return redirectToLogin();
    status.textContent = 'Изменения сохранены.';
    await populate();
  }

  async function update(user, changes) {
    try {
      await api(accountRoute(user.id), null, signal, 'PATCH', changes);
      await refreshAfter(user.id);
    } catch (error) { status.textContent = error.message; }
  }
  await populate();
}

async function renderPreference(target, signal, kind) {
  const schedule = kind === 'schedule';
  const route = '/settings/' + kind;
  const content = await api(route, null, signal);
  const section = panel(schedule ? 'Расписание' : 'Системные настройки',
    schedule ? 'Параметры хранятся по МСК. Автоматический запуск выключен.' : 'Общие настройки админ-панели', 'settings');
  const form = element('form', 'account-form');
  const message = statusMessage();
  const submit = submitButton('Сохранить');
  let values;
  if (schedule) {
    const minutes = inputControl('number', content.stockMinutes);
    minutes.min = 5;
    minutes.max = 1440;
    minutes.required = true;
    const time = inputControl('time', content.fullTime);
    form.append(field('Интервал остатков, мин.', minutes), field('Время полного обновления', time));
    values = () => ({ stockMinutes: Number(minutes.value), fullTime: time.value });
  } else {
    const pageSize = selectControl(options(['10', '25', '50', '100']), String(content.productPageSize));
    form.append(field('Товаров на странице по умолчанию', pageSize));
    values = () => ({ productPageSize: Number(pageSize.value) });
  }
  form.append(message, submit);
  submitForm(form, submit, message, async () => {
    const updated = await api(route, null, signal, 'PUT', values());
    if (!schedule) profile.productPageSize = updated.productPageSize;
    message.textContent = 'Настройка сохранена.';
  });
  section.append(form);
  target.append(section);
}

async function renderSettings(target, signal) {
  if (permitted('accounts.manage')) {
    target.replaceChildren();
    await renderAccounts(target, signal);
  } else {
    const section = panel('Профиль', 'Настройки вашего аккаунта', 'settings',
      button('Сменить пароль', changeOwnPassword));
    section.append(stats([['Пользователь', profile.displayName], ['Роль', profile.role.name]]));
    target.replaceChildren(section);
  }
  const grid = element('div', 'settings-grid');
  if (permitted('schedule.manage')) await renderPreference(grid, signal, 'schedule');
  if (permitted('system.manage')) await renderPreference(grid, signal, 'system');
  if (grid.childElementCount) target.append(grid);
}

const routes = {
  dashboard: ['Дашборд', 'Каталог, магазины и состояние тестового снимка', renderDashboard],
  products: ['Товары', 'Каталог, цены и остатки по магазинам', renderProducts],
  photos: ['Фотографии', 'Фотографии товарных групп', renderPhotoGroups],
  'stop-list': ['Стоп-лист', 'Управление видимостью товаров', (target, signal) => renderProducts(target, signal, true)],
  sync: ['Синхронизация', 'Результаты обновлений и журнал ядра', renderSync],
  history: ['История изменений', 'Административные операции', renderHistory],
  settings: ['Настройки', 'Доступ и параметры панели', renderSettings],
};

const sidebar = byId('sidebar');
const menu = byId('menu-toggle');
const navLinks = [...sidebar.querySelectorAll('nav a')];
const routePermission = {
  dashboard: 'products.read', products: 'products.read', photos: 'photos.manage',
  'stop-list': 'stop-list.manage', sync: 'sync.read', history: 'history.read',
};
const routeParams = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  sidebar.classList.toggle('open', open);
}

async function showScreen(focus) {
  const requestedHash = location.hash;
  if (dialog.open && !await allowEditorClose('Закрыть карточку')) {
    if (location.hash === requestedHash) window.history.replaceState(null, '', renderedHash || location.pathname);
    return;
  }
  if (location.hash !== requestedHash) return;
  renderedHash = requestedHash;
  screenRequest?.abort();
  dialogRequest?.abort();
  if (dialog.open) dialog.close();
  const request = new AbortController();
  screenRequest = request;
  const name = location.hash.slice(1).split('?')[0];
  const destination = Object.hasOwn(routes, name) ? name : 'dashboard';
  const key = !routePermission[destination] || permitted(routePermission[destination]) ? destination : 'settings';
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
async function closeEditor() {
  if (await allowEditorClose('Закрыть без сохранения')) dialog.close();
}
dialog.addEventListener('cancel', event => { event.preventDefault(); closeEditor(); });
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  guardEditor = null;
  dialogRequest?.abort();
  if (editorHash === location.hash) window.scrollTo(0, editorScroll);
});
byId('editor-close').addEventListener('click', closeEditor);
async function startSession() {
  const update = async () => {
    const current = await api('/auth/session');
    const changed = !profile || profile.role.id !== current.role.id ||
      JSON.stringify(profile.permissions) !== JSON.stringify(current.permissions);
    if (changed) {
      renderProfile(current);
      for (const link of navLinks) {
        const required = routePermission[link.hash.slice(1)];
        link.hidden = Boolean(required && !permitted(required));
      }
      await showScreen(false);
    } else if (profile.displayName !== current.displayName) renderProfile(current);
    else profile = current;
  };
  try { await update(); }
  catch (error) { return loadError(screen, error, startSession); }
  window.addEventListener('hashchange', () => showScreen(true));
  const refresh = () => update().catch(() => {});
  window.addEventListener('focus', refresh);
  setInterval(refresh, 30000);
}

if (loginPage) initLogin();
else startSession();
