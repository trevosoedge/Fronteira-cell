'use strict';

const drawings = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  screen: '<rect x="6" y="2.5" width="12" height="19" rx="2.2"/><path d="M10 18h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  refresh: '<path d="M20 7v5h-5M20 12a8 8 0 1 0-2.4 5.7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  camera: '<path d="M4 7h4l1.5-2h5L16 7h4a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="12.8" r="3.1"/>',
  undo: '<path d="M9 6 4 11l5 5M4 11h11a4 4 0 0 1 4 4v3"/>',
};
const $ = (selector) => document.querySelector(selector);
function addIcon(element, name) {
  element.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24">' + drawings[name] + '</svg>';
  return element;
}
function icon(name) {
  const span = document.createElement('span');
  span.dataset.icon = name;
  return addIcon(span, name);
}
document.querySelectorAll('[data-icon]').forEach((element) => addIcon(element, element.dataset.icon));

const BR_TIME = 'America/Sao_Paulo';
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dayLabel = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const completedLabel = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: BR_TIME });
const tabs = {
  pendentes: ['Reparos pendentes', 'Ordens em andamento na assistência.', 'clock'],
  prontos: ['Aparelhos prontos', 'Reparos concluídos e histórico de finalização.', 'check-circle'],
  telas: ['Compras de telas', 'Registros organizados por dia, com os valores de cada compra.', 'layers'],
};
const search = $('#search');
const filterDate = $('#filter-date');
const recordsPanel = $('#records');
const editor = $('#editor');
const form = $('#editor-form');
const confirmDialog = $('#confirmation');
const saveButton = $('#save-record');
const fileInput = $('#photos');
const updating = new Set();
let view = '';
let records = [];
let lastRevision = -1;
let initialError = false;
let currentRecord = null;
let editorKind = '';
let photoDrafts = [];
let saving = false;
let processingPhotos = false;
let toastTimeout;
let pendingRefreshes = 0;
let refreshAttempt = 0;
let active = false;
let restrictedLink = false;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, className, action, symbol) {
  const element = node('button', null, 'button ' + className);
  element.type = 'button';
  if (symbol) element.append(icon(symbol));
  element.append(text);
  element.addEventListener('click', action);
  return element;
}

const money = (cents) => currency.format(cents / 100);
const dayTotal = (items) => items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
const plainDate = (date) => date.split('-').reverse().join('/');
const normalized = (value) => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function localNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BR_TIME, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts();
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: fields.year + '-' + fields.month + '-' + fields.day, time: fields.hour + ':' + fields.minute };
}

function shareKey() {
  return new URLSearchParams(window.location.hash.slice(1)).get('acesso');
}

function goTo(target) {
  const key = shareKey();
  const hash = key ? '#acesso=' + encodeURIComponent(key) + '&aba=' + target : '#' + target;
  if (window.location.hash !== hash) window.location.hash = hash;
  selectView();
}

function selectView() {
  const hash = window.location.hash.slice(1);
  const tab = shareKey() ? new URLSearchParams(hash).get('aba') : hash;
  const target = Object.hasOwn(tabs, tab) ? tab : 'pendentes';
  if (target === view) return;
  view = target;
  search.value = '';
  filterDate.value = '';
  $('#list-title').textContent = tabs[view][0];
  $('#list-description').textContent = tabs[view][1];
  search.placeholder = view === 'telas' ? 'Buscar tela ou fornecedor…' : 'Buscar aparelho ou cliente…';
  $('#date-filter').hidden = view !== 'telas';
  document.querySelectorAll('[data-tab]').forEach((link) => {
    if (link.dataset.tab === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  render();
}

function connection(state, label) {
  const badge = $('#connection');
  badge.dataset.state = state;
  badge.querySelector('span').textContent = label;
}

function notice(message) {
  const block = $('#notice');
  block.hidden = !message;
  block.querySelector('p').textContent = message || '';
}

function toast(message, error = false) {
  const block = $('#toast');
  clearTimeout(toastTimeout);
  block.lastElementChild.textContent = message;
  block.dataset.error = String(error);
  block.hidden = false;
  toastTimeout = setTimeout(() => { block.hidden = true; }, 3700);
}

async function request(path, method = 'GET', data) {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok && response.headers.get('Content-Type')?.includes('application/json')) return result;
  const error = new Error(result.error || 'Não foi possível conectar. Tente novamente.');
  error.status = response.status;
  throw error;
}

async function refresh() {
  const attempt = ++refreshAttempt;
  pendingRefreshes++;
  try {
    const data = await request('/api/registros?desde=' + lastRevision);
    if (attempt < refreshAttempt) return true;
    restrictedLink = false;
    const hadError = initialError;
    initialError = false;
    if (data.revision > lastRevision && Array.isArray(data.records)) {
      lastRevision = data.revision;
      records = data.records;
      render();
    } else if (hadError) {
      render();
    }
    notice('');
    connection('live', 'Atualização automática');
    return true;
  } catch (error) {
    if (attempt < refreshAttempt) return false;
    const restricted = error.status === 401 || error.status === 403 || error.status === 404;
    restrictedLink = restricted;
    if (restricted) {
      records = [];
      lastRevision = -1;
      ['#pending-count', '#ready-count', '#today-total'].forEach((id) => { $(id).textContent = '—'; });
    }
    connection('offline', restricted ? 'Link indisponível' : 'Sem conexão');
    notice(restricted ? 'Abra o link compartilhado do painel para acessar os registros.' : 'Não foi possível atualizar os registros.');
    initialError = true;
    render();
    return false;
  } finally {
    pendingRefreshes--;
  }
}

function renderStats() {
  if (lastRevision < 0) return;
  const repairs = records.filter((item) => item.kind === 'repair');
  const ready = repairs.filter((item) => item.completedAt).length;
  const date = localNow().date;
  $('#pending-count').textContent = repairs.length - ready;
  $('#ready-count').textContent = ready;
  $('#today-total').textContent = money(dayTotal(records.filter((item) => item.kind === 'screen' && item.date === date)));
}

function empty(title, description, symbol, action) {
  const emptyState = node('div', null, 'empty');
  const emblem = icon(symbol);
  emblem.classList.add('empty-icon');
  emptyState.append(emblem, node('h3', title));
  if (description) emptyState.append(node('p', description));
  if (action) emptyState.append(action);
  return emptyState;
}

function table(recordsForTable, columns, rowFor) {
  const wrapper = node('div', null, 'table-wrap');
  const element = node('table');
  const heading = element.createTHead().insertRow();
  columns.forEach((name) => {
    const cell = node('th', name);
    cell.scope = 'col';
    heading.append(cell);
  });
  const tbody = element.createTBody();
  recordsForTable.forEach((item) => {
    const row = tbody.insertRow();
    rowFor(item).forEach((content, index) => {
      const cell = row.insertCell();
      cell.dataset.label = columns[index];
      if (Array.isArray(content)) cell.append(...content);
      else cell.append(content);
    });
  });
  wrapper.append(element);
  return wrapper;
}

function pair(primary, secondary) {
  const pairContent = [node('strong', primary)];
  if (secondary) pairContent.push(node('small', secondary));
  return pairContent;
}

function repairRow(item) {
  const customer = pair(item.customer);
  const phoneNumber = item.phone.replace(/[^+\d]/g, '');
  if (item.phone) {
    const phone = node('small');
    if (phoneNumber) {
      const link = node('a', item.phone);
      link.href = 'tel:' + phoneNumber;
      phone.append(link);
    } else phone.textContent = item.phone;
    customer.push(phone);
  }
  const count = item.photos?.length ?? 0;
  const details = pair(item.model, item.service);
  if (count) details.push(node('small', count + (count === 1 ? ' foto' : ' fotos')));
  const dates = pair(plainDate(item.date), item.time);
  if (item.completedAt) dates.push(node('small', 'Pronto em ' + completedLabel.format(new Date(item.completedAt)), 'ready-label'));
  const actions = node('div', null, 'row-actions');
  const status = button(item.completedAt ? 'Reabrir' : 'Marcar pronto', item.completedAt ? 'subtle' : 'status-action', () => changeStatus(item), item.completedAt ? 'undo' : 'check-circle');
  status.disabled = updating.has(item.id);
  actions.append(button('Abrir ficha', 'subtle', () => openEditor('repair', item)), status);
  return [details, customer, dates, node('span', item.price == null ? '—' : money(item.price), 'money'), actions];
}

function screenRow(item) {
  const actions = node('div', null, 'row-actions');
  actions.append(button('Editar', 'subtle', () => openEditor('screen', item)));
  return [
    pair(item.model, item.supplier),
    String(item.quantity),
    node('span', money(item.unitPrice), 'money'),
    node('strong', money(item.quantity * item.unitPrice), 'money'),
    actions,
  ];
}

function renderDays(items) {
  const days = new Map();
  items.forEach((item) => {
    if (!days.has(item.date)) days.set(item.date, []);
    days.get(item.date).push(item);
  });
  const sections = [];
  days.forEach((itemsForDate, date) => {
    const section = node('section', null, 'day');
    const heading = node('div', null, 'day-header');
    const title = node('h3', dayLabel.format(new Date(date + 'T12:00:00Z')));
    const total = node('p');
    total.append('Total do dia ', node('strong', money(dayTotal(itemsForDate))));
    heading.append(title, total);
    section.append(heading, table(itemsForDate, ['Tela / fornecedor', 'Qtd.', 'Valor unitário', 'Total', 'Ações'], screenRow));
    sections.push(section);
  });
  return sections;
}

function listItems() {
  const text = normalized(search.value);
  const queryDigits = text.replace(/\D/g, '');
  const byDate = (a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '') || b.createdAt.localeCompare(a.createdAt);
  if (view === 'telas') {
    return records.filter((item) => item.kind === 'screen' && (!filterDate.value || item.date === filterDate.value) &&
      normalized([item.model, item.supplier, item.notes].join(' ')).includes(text)).sort(byDate);
  }
  const ready = view === 'prontos';
  return records.filter((item) => {
    if (item.kind !== 'repair' || !!item.completedAt !== ready) return false;
    const fields = [item.model, item.service, item.customer, item.phone];
    return normalized(fields.join(' ')).includes(text) || (queryDigits && /^[+()0-9 .-]+$/.test(text) && item.phone.replace(/\D/g, '').includes(queryDigits));
  }).sort(ready ? (a, b) => b.completedAt.localeCompare(a.completedAt) || byDate(a, b) : byDate);
}

function render() {
  if (!view) return;
  renderStats();
  recordsPanel.setAttribute('aria-busy', String(lastRevision < 0 && !initialError));
  $('#reset-date').disabled = !filterDate.value;
  if (lastRevision < 0) {
    if (initialError) recordsPanel.replaceChildren();
    else recordsPanel.replaceChildren(empty('Carregando registros', '', 'refresh'));
    return;
  }
  const items = listItems();
  if (items.length > 0) {
    if (view === 'telas') recordsPanel.replaceChildren(...renderDays(items));
    else recordsPanel.replaceChildren(table(items, ['Aparelho / serviço', 'Cliente / telefone', 'Data e horário', 'Valor', 'Ações'], repairRow));
    return;
  }
  if (search.value.trim() || filterDate.value) {
    recordsPanel.replaceChildren(empty('Nenhum resultado', 'Altere a busca ou limpe os filtros.', 'search',
      button('Limpar filtros', 'subtle', () => { search.value = ''; filterDate.value = ''; render(); })));
    return;
  }
  if (view === 'prontos') {
    recordsPanel.replaceChildren(empty('Nenhum aparelho pronto', 'Os aparelhos aparecem aqui quando você marca o reparo como pronto.', tabs[view][2]));
  } else if (view === 'telas') {
    recordsPanel.replaceChildren(empty('Nenhuma compra registrada', 'Adicione as telas compradas e acompanhe o total de cada dia.', tabs[view][2],
      button('Registrar tela', 'subtle', () => openEditor('screen'), 'plus')));
  } else {
    recordsPanel.replaceChildren(empty('Nenhum reparo pendente', 'Abra uma ordem para registrar a entrada de um aparelho.', tabs[view][2],
      button('Nova ordem', 'subtle', () => openEditor('repair'), 'plus')));
  }
}

function field(name) {
  return form.elements.namedItem(name);
}

function priceText(cents) {
  return cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',');
}

function cents(value) {
  const clean = value.trim().replace(/^R\$\s*/i, '');
  if (!clean) return null;
  let decimal = clean;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(decimal)) decimal = decimal.replaceAll('.', '');
  if (!/^\d{1,6}([,.]\d{1,2})?$/.test(decimal)) throw new Error('Informe o valor em reais, como 125,50.');
  return Math.round(Number(decimal.replace(',', '.')) * 100);
}

function updateLineTotal() {
  let total = '—';
  try {
    const value = cents(field('unitPrice').value) ?? 0;
    total = money(value * Math.max(0, Number(field('quantity').value)));
  } catch { /* The submit handler reports invalid values. */ }
  $('#line-total').textContent = total;
}

function showFormError(message) {
  const label = $('#editor-error');
  label.textContent = message || '';
  label.hidden = !message;
  if (message) label.scrollIntoView({ block: 'nearest' });
}

function photoUrl(id, photo) {
  return '/api/fotos/' + id + '/' + photo;
}

function renderPhotos() {
  const list = $('#photo-list');
  const thumbnails = photoDrafts.map((photo, index) => {
    const frame = node('div', null, 'photo');
    const link = node('a');
    link.href = photo.url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.setAttribute('aria-label', 'Abrir foto ' + (index + 1));
    const image = node('img');
    image.src = photo.url;
    image.alt = 'Foto ' + (index + 1) + ' do aparelho';
    link.append(image);
    const remove = node('button', null, 'icon-button');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remover foto ' + (index + 1));
    remove.append(icon('close'));
    remove.addEventListener('click', () => {
      if (photo.base64) URL.revokeObjectURL(photo.url);
      photoDrafts = photoDrafts.filter((draft) => draft !== photo);
      renderPhotos();
    });
    frame.append(link, remove);
    return frame;
  });
  list.replaceChildren(...thumbnails);
  $('#photo-picker').hidden = photoDrafts.length >= 4;
}

function clearPhotos() {
  photoDrafts.forEach((photo) => { if (photo.base64) URL.revokeObjectURL(photo.url); });
  photoDrafts = [];
}

function openEditor(kind, item = null) {
  if (editor.open || saving) return;
  clearPhotos();
  editorKind = kind;
  currentRecord = item || { id: crypto.randomUUID(), version: null, kind };
  form.reset();
  showFormError('');
  const isRepair = kind === 'repair';
  $('#repair-fields').hidden = !isRepair;
  $('#screen-fields').hidden = isRepair;
  [...$('#repair-fields').querySelectorAll('input, textarea')].forEach((input) => { input.disabled = !isRepair; });
  [...$('#screen-fields').querySelectorAll('input, textarea')].forEach((input) => { input.disabled = isRepair; });
  $('#delete-record').hidden = !item;
  const now = localNow();
  if (isRepair) {
    $('#editor-title').textContent = item ? 'Ficha do aparelho' : 'Nova ordem de serviço';
    $('#editor-description').textContent = item?.completedAt ? 'Concluído em ' + completedLabel.format(new Date(item.completedAt)) : 'Dados do cliente, do aparelho e do reparo.';
    field('customer').value = item?.customer ?? '';
    field('phone').value = item?.phone ?? '';
    field('repairModel').value = item?.model ?? '';
    field('service').value = item?.service ?? '';
    field('repairDate').value = item?.date ?? now.date;
    field('repairTime').value = item?.time ?? now.time;
    field('price').value = priceText(item?.price);
    field('repairNotes').value = item?.notes ?? '';
    photoDrafts = (item?.photos ?? []).map((id) => ({ id, url: photoUrl(item.id, id) }));
    renderPhotos();
  } else {
    $('#editor-title').textContent = item ? 'Editar compra de tela' : 'Registrar compra de tela';
    $('#editor-description').textContent = 'A compra será agrupada pela data informada.';
    field('screenModel').value = item?.model ?? '';
    field('screenDate').value = item?.date ?? now.date;
    field('supplier').value = item?.supplier ?? '';
    field('quantity').value = item?.quantity ?? 1;
    field('unitPrice').value = priceText(item?.unitPrice);
    field('screenNotes').value = item?.notes ?? '';
    updateLineTotal();
  }
  editor.showModal();
  showFormError('');
  (isRepair ? field('customer') : field('screenModel')).focus();
  $('.dialog-body').scrollTop = 0;
}

async function compressPhoto(file) {
  const localUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = localUrl;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error();
    const canvas = node('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error();
    let maxSide = 1440;
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL('image/jpeg', .83 - .06 * attempt).split(',')[1];
      if (base64 && base64.length <= 460_000) {
        const jpeg = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        return { base64, url: URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' })) };
      }
      maxSide *= .8;
    }
    throw new Error();
  } finally {
    URL.revokeObjectURL(localUrl);
  }
}

async function addPhotos() {
  const available = 4 - photoDrafts.length;
  const files = [...fileInput.files];
  fileInput.value = '';
  if (!files.length || processingPhotos) return;
  processingPhotos = true;
  saveButton.disabled = true;
  fileInput.disabled = true;
  let invalid = false;
  try {
    for (const file of files.slice(0, available)) {
      try {
        if (file.size > 25_000_000) throw new Error();
        photoDrafts.push(await compressPhoto(file));
      } catch { invalid = true; }
    }
    renderPhotos();
    if (invalid) showFormError('Uma foto não pôde ser aberta. Use JPG, PNG ou WebP com até 25 MB.');
    else if (files.length > available) showFormError('O limite é de 4 fotos por ordem.');
    else showFormError('');
  } finally {
    processingPhotos = false;
    saveButton.disabled = false;
    fileInput.disabled = false;
  }
}

function editorData() {
  const value = (name) => field(name).value;
  if (editorKind === 'repair') return {
    version: currentRecord.version,
    customer: value('customer'),
    phone: value('phone'),
    model: value('repairModel'),
    service: value('service'),
    date: value('repairDate'),
    time: value('repairTime'),
    price: cents(value('price')),
    notes: value('repairNotes'),
    keepPhotos: photoDrafts.filter((photo) => photo.id).map((photo) => photo.id),
    newPhotos: photoDrafts.filter((photo) => photo.base64).map((photo) => photo.base64),
  };
  return {
    version: currentRecord.version,
    model: value('screenModel'),
    date: value('screenDate'),
    supplier: value('supplier'),
    quantity: Number(value('quantity')),
    unitPrice: cents(value('unitPrice')),
    notes: value('screenNotes'),
  };
}

const recordUrl = (item) => '/api/registros/' + item.kind + '/' + item.id;
async function changeStatus(item) {
  if (updating.has(item.id)) return;
  updating.add(item.id);
  render();
  try {
    await request(recordUrl(item), 'PATCH', { version: item.version, status: item.completedAt ? 'pending' : 'ready' });
    await refresh();
    toast(item.completedAt ? 'Ordem reaberta em Pendentes.' : 'Aparelho movido para Prontos.');
  } catch (error) {
    toast(error.message, true);
    if (error.status === 409 || error.status === 404) void refresh();
  } finally {
    updating.delete(item.id);
    render();
  }
}

function setSaving(value) {
  saving = value;
  saveButton.disabled = value;
  $('#delete-record').disabled = value;
  $('#confirm-delete').disabled = value;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || processingPhotos) return;
  let data;
  try { data = editorData(); }
  catch (error) { showFormError(error.message); return; }
  showFormError('');
  setSaving(true);
  saveButton.textContent = 'Salvando…';
  try {
    const saved = await request(recordUrl(currentRecord), 'PUT', data);
    editor.close();
    await refresh();
    goTo(saved.kind === 'screen' ? 'telas' : (saved.completedAt ? 'prontos' : 'pendentes'));
    toast(saved.kind === 'screen' ? 'Compra de tela salva.' : 'Ordem salva.');
  } catch (error) {
    showFormError(error.message);
    if (error.status === 409 || error.status === 404) void refresh();
  } finally {
    setSaving(false);
    saveButton.textContent = 'Salvar';
  }
});

$('#delete-record').addEventListener('click', () => {
  $('#confirm-message').textContent = editorKind === 'repair'
    ? 'A ordem de ' + (currentRecord.customer || '') + ' e as fotos serão removidas.'
    : 'A compra de ' + (currentRecord.model || '') + ' será removida.';
  confirmDialog.showModal();
});
$('#confirm-delete').addEventListener('click', async () => {
  if (saving) return;
  setSaving(true);
  try {
    await request(recordUrl(currentRecord), 'DELETE', { version: currentRecord.version });
    confirmDialog.close();
    editor.close();
    await refresh();
    toast('Registro excluído.');
  } catch (error) {
    confirmDialog.close();
    showFormError(error.message);
    if (error.status === 409 || error.status === 404) void refresh();
  } finally {
    setSaving(false);
  }
});
document.querySelectorAll('[data-close]').forEach((element) => {
  element.addEventListener('click', () => { if (!saving && !processingPhotos) editor.close(); });
});
editor.addEventListener('cancel', (event) => { if (saving || processingPhotos) event.preventDefault(); });
editor.addEventListener('close', () => { if (!editor.open) clearPhotos(); });
confirmDialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
['#cancel-confirm', '#cancel-confirm-top'].forEach((selector) => {
  $(selector).addEventListener('click', () => { if (!saving) confirmDialog.close(); });
});

$('#new-repair').addEventListener('click', () => openEditor('repair'));
$('#new-screen').addEventListener('click', () => openEditor('screen'));
$('#retry').addEventListener('click', () => { void refresh(); });
document.querySelectorAll('[data-view]').forEach((element) => {
  element.addEventListener('click', () => {
    goTo(element.dataset.view);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('.workspace').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
  });
});
search.addEventListener('input', render);
filterDate.addEventListener('change', render);
$('#reset-date').addEventListener('click', () => { filterDate.value = ''; render(); });
field('quantity').addEventListener('input', updateLineTotal);
field('unitPrice').addEventListener('input', updateLineTotal);
fileInput.addEventListener('change', addPhotos);
window.addEventListener('hashchange', selectView);
window.addEventListener('online', () => { if (active) void refresh(); });
window.addEventListener('offline', () => { connection('offline', 'Sem conexão'); });
document.addEventListener('visibilitychange', () => { if (active && !document.hidden) void refresh(); });
setInterval(() => {
  if (active && !document.hidden && pendingRefreshes === 0) void refresh();
}, 4000);
setInterval(() => { if (active && !document.hidden) renderStats(); }, 45_000);

document.querySelectorAll('[data-tab], .brand').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!shareKey() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    goTo(link.dataset.tab ?? 'pendentes');
  });
});

async function start() {
  selectView();
  try {
    const key = shareKey();
    if (key) await request('/api/acesso', 'POST', { key });
    const success = await refresh();
    if (!success && restrictedLink) {
      throw new Error('Abra o link compartilhado do painel para acessar os registros.');
    }
    active = true;
    $('#access-gate').hidden = true;
    $('#panel').hidden = false;
    $('#connection').hidden = false;
  } catch (error) {
    $('#access-message').textContent = error.message;
  }
}
void start();
