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
const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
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
  confirmed: ['Подтверждена', 'good'], retained_confirmed: ['Предыдущая подтверждённая', 'warning'],
  manual_fallback: ['Ручная резервная', 'warning'], unknown: ['Статус не указан', 'neutral'],
};
const stockStatuses = {
  available: ['В наличии', 'good'], unavailable: ['Нет в наличии', 'neutral'],
  zero: ['Ноль', 'neutral'], negative: ['Отрицательный', 'warning'], unknown: ['Неизвестно', 'neutral'],
};
const options = values => values.map(value => [value, value]);
const duration = ms => ms == null ? '—' : precise.format(ms / 1000) + ' с';
const screen = byId('screen');
const dialog = byId('editor');
const details = byId('editor-fields');
let screenRequest;
let dialogRequest;

class ApiError extends Error {}

async function api(resource, query, signal) {
  const suffix = query?.size ? '?' + query : '';
  const response = await fetch('/api/admin/v1' + resource + suffix, { signal, cache: 'no-store' });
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
  control.title = 'Недоступно в режиме чтения';
  return control;
}

function openDetails(title, read, render) {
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
      details.replaceChildren(...render(data));
      details.removeAttribute('aria-busy');
    } catch (error) {
      if (!request.signal.aborted) loadError(details, error, refresh);
    }
  }
  refresh();
}

function pagedView({ listing, target, parameters, resource, render, signal, loadLabel }) {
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
  const tableView = table(['Магазин', 'Статус', 'Количество']);
  tableView.update(item.stocks.map(stock => [
    names.get(stock.storeId) ?? stock.storeId, pill(...stockStatuses[stock.status]), count(stock.quantity),
  ]));
  return tableView.view;
}

function showProduct(id, stores) {
  dialog.classList.add('product-editor');
  dialog.classList.remove('sync-report');
  openDetails('Карточка товара · ' + id, signal => api('/products/' + encodeURIComponent(id), null, signal), item => {
    const price = item.price == null ? '—' : money.format(item.price);
    const values = stats([
      ['Название', textValue(item.name)], ['Исходное название Saby', textValue(item.sourceName)],
      ['Категория', textValue(item.category)], ['Бренд', textValue(item.brand)], ['Линейка', textValue(item.line)],
      ['Цена', price], ['Статус цены', pill(...priceStatuses[item.priceStatus])],
      ['Дата подтверждения, МСК', formatDate(item.priceConfirmedAt)],
    ]);
    return [values, element('h3', '', 'Остатки по магазинам'), stockTable(stores, item),
      element('p', 'caption', 'Знак «—» означает, что точное количество не сохранено ядром.'),
      disabledAction('Редактировать товар'), disabledAction('Загрузить фото')];
  });
}

async function renderProducts(target, signal) {
  const [facets, { items: stores }] = await Promise.all([api('/catalog-facets', null, signal), api('/stores', null, signal)]);
  if (signal.aborted) return;
  const section = panel('Карточки товаров', 'Товары и остатки из тестовой SQLite', 'list');
  section.classList.add('products-panel');
  const params = routeParams();
  const toolbar = element('div', 'filters product-filters');
  const search = inputControl('search', params.get('q') ?? '');
  search.placeholder = 'ID или название';
  search.maxLength = 200;
  toolbar.append(field('Поиск', search));
  const definitions = [
    ['category', 'Категория', options(facets.categories), 'Все категории'],
    ['brand', 'Бренд', options(facets.brands), 'Все бренды'],
    ['line', 'Линейка товара', options(facets.lines), 'Все линейки'],
    ['store', 'Магазин', stores.map(store => [store.id, store.name]), 'Все магазины'],
    ['availability', 'Наличие', [['available', 'В наличии'], ['unavailable', 'Нет в наличии'], ['unknown', 'Неизвестно'], ['negative', 'Отрицательный остаток']], 'Любое'],
    ['priceStatus', 'Статус цены', [...Object.entries(priceStatuses).map(([id, [label]]) => [id, label]), ['attention', 'Требует внимания']], 'Любой'],
  ];
  const controls = definitions.map(([key, label, choices, all]) => {
    const input = selectFilter(label, choices, all, params.get(key) ?? '');
    toolbar.append(input.view);
    return [key, input.control];
  });
  const clear = button('Сбросить фильтры', () => {
    search.value = '';
    controls.forEach(([, control]) => { control.value = ''; });
    page.reset();
  });
  toolbar.append(clear);
  const listing = table(['ID', 'Исходное название Saby', 'Название', 'Категория', 'Цена', 'Остатки', 'Действие']);
  section.append(toolbar, element('p', 'caption', 'Массовые действия, редактирование, стоп-лист и загрузка фото недоступны в режиме чтения.'));
  target.replaceChildren(section);
  const page = pagedView({
    listing, target: section, signal, resource: '/products', loadLabel: 'Загрузка товаров…',
    parameters: () => new URLSearchParams([['q', search.value], ...controls.map(([key, control]) => [key, control.value])]),
    render: item => {
      const stock = item.storeStock;
      const price = element('span', 'product-name', item.price == null ? '—' : money.format(item.price));
      price.append(pill(...priceStatuses[item.priceStatus]));
      const action = button('Открыть', () => showProduct(item.id, stores));
      action.setAttribute('aria-label', 'Открыть товар ' + item.id);
      return [item.id, textValue(item.sourceName), item.name, textValue(item.category), price,
        stock ? pill(stock.quantity == null ? stockStatuses[stock.status][0] : count(stock.quantity) + ' шт.', stockStatuses[stock.status][1])
          : pill(...stockStatuses[item.availability]), action];
    },
  });
  search.addEventListener('input', () => page.reset(true));
  controls.forEach(([, control]) => control.addEventListener('change', () => page.reset()));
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
  const { totals, stores, updated, runs } = data;
  const latest = runs[0];
  const metrics = metricCards([
    ['box', 'pink', 'Всего товаров', count(totals.products), 'Позиций в SQLite', 'products'],
    ['store', 'cyan', 'Магазины', count(totals.stores), 'В снимке каталога'],
    ['sync', 'cyan', 'Последняя синхронизация', latest ? formatDate(latest.startedAt) : '—',
      latest ? stateAppearance(latest)[0] + ' · ' + duration(latest.durationMs) : 'Журнал пуст', latest ? 'sync?run=' + latest.id : 'sync'],
    ['warning', 'pink', 'Требуют внимания', count(totals.priceAttention), 'Статусы цен', 'products?priceStatus=attention'],
  ]);
  const grid = element('div', 'monitor-grid');
  const catalog = panel('Статистика каталога', 'Действующие значения в SQLite', 'box', routeLink('products'));
  catalog.append(stats([
    ['В наличии', sectionLink('products?availability=available', count(totals.available))],
    ['Нет в наличии', sectionLink('products?availability=unavailable', count(totals.unavailable))],
    ['Неизвестное наличие товаров', sectionLink('products?availability=unknown', count(totals.unknown))],
    ['Пар товар–магазин', count(totals.stockRows)],
    ['Неизвестных остатков', count(totals.unknownStocks)],
    ['Отрицательных остатков по магазинам', count(totals.negativeStocks)],
    ['Товаров с отрицательным остатком', sectionLink('products?availability=negative', count(totals.negativeProducts))],
    ['Подтверждённые цены', sectionLink('products?priceStatus=confirmed', count(totals.priceStatuses.confirmed))],
    ['Сохранены предыдущие цены', sectionLink('products?priceStatus=retained_confirmed', count(totals.priceStatuses.retained_confirmed))],
    ['Ручные резервные цены', sectionLink('products?priceStatus=manual_fallback', count(totals.priceStatuses.manual_fallback))],
    ['Цена без статуса', sectionLink('products?priceStatus=unknown', count(totals.priceStatuses.unknown))],
  ]));
  const storesPanel = panel('Состояние магазинов', 'Остатки по последнему принятому снимку', 'store');
  storesPanel.classList.add('stores-panel');
  const storeTable = table(['Магазин', 'В наличии', 'Ноль', 'Отрицательные', 'Неизвестные'], true);
  storeTable.update(stores.map(store => [
    sectionLink('products?store=' + encodeURIComponent(store.id), store.name),
    count(store.available), count(store.zero), count(store.negative), count(store.unknown),
  ]));
  storesPanel.append(storeTable.view);
  const system = panel('Состояние системы', 'Локальный доступ к тестовой SQLite', 'settings');
  system.append(stats([
    ['Backend API', pill('Доступен', 'good')], ['SQLite', pill('Только чтение', 'cyan')],
    ['Ревизия', count(data.revision)], ['Обновление остатков, МСК', formatDate(updated.stock)],
    ['Полное обновление, МСК', formatDate(updated.full)],
  ]));
  const sync = panel('Последние синхронизации', 'История ядра · МСК', 'sync', routeLink('sync'));
  const recent = element('ul', 'records');
  for (const run of runs) {
    const [caption, tone] = stateAppearance(run);
    recent.append(record('sync', tone, syncTypes[run.mode] ?? run.mode, caption, runLink(run, formatDate(run.startedAt))));
  }
  sync.append(runs.length ? recent : element('p', 'caption', 'В тестовой SQLite пока нет запусков синхронизации.'));
  const activity = panel('Последние действия', 'История изменений админ-панели', 'clock', routeLink('history'));
  activity.append(element('p', 'caption', 'Журнал административных действий недоступен в режиме чтения.'));
  grid.append(catalog, storesPanel, system, sync, activity);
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
      ['Начало, МСК', formatDate(run.startedAt)], ['Завершение, МСК', formatDate(run.endedAt)],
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
  toolbar.append(mode.view, outcome.view, field('С даты, МСК', from), field('По дату, МСК', to));
  const listing = table(['ID', 'Дата, МСК', 'Тип', 'Длительность', 'Запросы', 'Результат', 'Журнал']);
  section.append(element('p', 'caption', 'Ручной запуск и настройка расписания недоступны в режиме чтения.'), toolbar);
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

function unavailable(title, subtitle, symbol, label) {
  return target => {
    const section = panel(title, subtitle, symbol);
    section.append(element('p', 'caption', 'Раздел пока недоступен. Панель работает в режиме чтения.'), disabledAction(label));
    target.replaceChildren(section);
  };
}

const routes = {
  dashboard: ['Дашборд', 'Каталог, магазины и состояние тестового снимка', renderDashboard],
  products: ['Товары', 'Каталог, цены и остатки по магазинам', renderProducts],
  'stop-list': ['Стоп-лист', 'Управление видимостью товаров', unavailable('Стоп-лист', 'Управление товарами', 'ban', 'Добавить в стоп-лист')],
  sync: ['Синхронизация', 'Результаты обновлений и журнал ядра', renderSync],
  history: ['История изменений', 'Административные операции', unavailable('История изменений', 'Журнал действий', 'clock', 'Открыть журнал действий')],
  settings: ['Настройки', 'Доступ и параметры панели', unavailable('Настройки', 'Управление параметрами', 'settings', 'Изменить настройки')],
};

const sidebar = byId('sidebar');
const menu = byId('menu-toggle');
const navLinks = [...sidebar.querySelectorAll('nav a')];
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
