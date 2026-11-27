'use strict';
function el(id) { return document.getElementById(id); }
function val(id) { return el(id).value.trim(); }
function say(message) { el('notice').textContent = message; }
function request(path, body, done, rawFile, finished, failed) {
  var reportError = failed || say;
  var xhr = new XMLHttpRequest();
  xhr.open(body === null ? 'GET' : 'POST', path);
  xhr.onload = function () {
    var response;
    try { response = JSON.parse(xhr.responseText); }
    catch (error) { reportError('Resposta inesperada do computador.'); return; }
    if (xhr.status >= 200 && xhr.status < 300) { done(response); }
    else { reportError(response.erro || 'Não foi possível concluir.'); }
  };
  if (finished) { xhr.onloadend = finished; }
  xhr.onerror = function () { reportError('Sem conexão com o computador. Tente novamente.'); };
  if (body !== null) {
    xhr.setRequestHeader('Content-Type', rawFile ? 'application/octet-stream' : 'application/json');
    xhr.setRequestHeader('X-Compras', document.querySelector('meta[name=compras-token]').content);
  }
  xhr.send(rawFile || (body === null ? null : JSON.stringify(body)));
}
function result(target, title, detail, action) {
  var button = document.createElement('button');
  var caption = document.createElement('small');
  button.className = 'result';
  button.textContent = title;
  caption.textContent = detail;
  button.appendChild(caption);
  button.onclick = action;
  target.appendChild(button);
}
function bindSearch(input, output, path, render) {
  var timer, revision = 0;
  function update() {
    clearTimeout(timer);
    var query = val(input);
    var current = ++revision;
    el(output).textContent = '';
    if (!query) { return; }
    timer = setTimeout(function () {
      var url = path(query);
      if (!url) { return; }
      request(url, null, function (data) {
        if (current !== revision || val(input) !== query) { return; }
        el(output).textContent = data.length ? '' : 'Nenhum resultado nesta busca.';
        data.forEach(render);
      });
    }, 180);
  }
  el(input).oninput = update;
  return update;
}
var order, chosen, editing, savedOrders = [];
var listMode = '';
var historyFolder = null;
var savedOrderId = null;

var catalogMode = 'suppliers';
var activePanel = 'homePanel';
var orderRequest = 0;

function showPanel(panel, tab) {
  activePanel = panel;
  ['homePanel', 'editor', 'catalogPanel', 'salesPanel'].forEach(function (id) {
    el(id).hidden = id !== panel;
  });
  ['home', 'browseSuppliers', 'browseProducts', 'browseSales'].forEach(function (id) {
    if (id === tab) { el(id).setAttribute('aria-current', 'page'); }
    else { el(id).removeAttribute('aria-current'); }
  });
  el('resume').hidden = panel === 'editor' || !order || savedOrderId === order.id;
}

function showStep(step) {
  el('detailsPanel').hidden = step !== 'details';
  el('itemsPanel').hidden = step !== 'items';
  el('detailsStep').setAttribute('aria-pressed', String(step === 'details'));
  el('itemsStep').setAttribute('aria-pressed', String(step === 'items'));
}

function statusLabel(data) {
  return data.status === 'Pedido feito' ? 'Em aberto' : data.status;
}
function start(data) {
  order = data || {id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), supplier: null, items: [], status: 'Rascunho'};
  showPanel('editor', 'home');
  var closed = order.status === 'Encerrado';
  if (closed) { el('editor').classList.add('closed-order'); }
  else { el('editor').classList.remove('closed-order'); }
  el('orderStatus').textContent = statusLabel(order);
  el('saveFeedback').textContent = '';
  el('closeOrder').hidden = statusLabel(order) !== 'Em aberto';
  ['draft', 'finish', 'supplierQuery', 'seller', 'phone', 'productQuery',
    'name', 'qty', 'unit', 'price', 'add', 'delivery', 'payment', 'notes'].forEach(function (id) {
    el(id).disabled = closed;
  });
  el('supplierQuery').value = '';
  el('productQuery').value = '';
  el('supplierResults').textContent = '';
  el('delivery').value = order.delivery || '';
  el('payment').value = order.payment || '';
  el('notes').value = order.notes || '';
  el('summaryLabel').hidden = true;
  el('only').checked = true;
  clearLine();
  showSupplier();
  showItems();
  searchProducts();
  showStep(data ? 'items' : 'details');
}
function showSupplier() {
  var supplier = order.supplier;
  el('selectedSupplier').textContent = supplier ? supplier[1] + (supplier[3] ? ' · ' + supplier[3] : '') : '';
  el('contact').hidden = !supplier || order.status === 'Encerrado';
  el('only').disabled = !supplier || order.status === 'Encerrado';
  el('seller').value = supplier ? supplier[5] : '';
  el('phone').value = supplier ? supplier[6] : '';
}
function clearLine() {
  el('line').reset();
  chosen = null;
  el('orderSales').textContent = '';
  editing = null;
  el('add').textContent = 'Adicionar item';
}
function money(value) { return 'R$ ' + value.toFixed(2).replace('.', ','); }
function showItems() {
  var target = el('items');
  var total = 0, missing = 0;
  target.textContent = order.items.length ? '' : 'Nenhum item adicionado.';
  order.items.forEach(function (item, i) {
    var row = document.createElement('div');
    var description = document.createElement('div');
    var edit = document.createElement('button');
    var remove = document.createElement('button');
    row.className = 'item';
    if (item.price === null) { missing++; } else { total += Math.round(item.price * item.qty * 100) / 100; }
    description.textContent = item.qty + ' ' + item.unit + ' · ' + item.name +
      (item.external ? ' · Ref. ' + item.external : '') +
      (item.price === null ? '' : ' · ' + money(item.price * item.qty));
    edit.textContent = 'Editar';
    edit.onclick = function () {
      editing = i;
      chosen = item;
      showSales(el('orderSales'), item.code);
      el('name').value = item.name;
      el('qty').value = String(item.qty).replace('.', ',');
      el('unit').value = item.unit;
      el('price').value = item.price === null ? '' : String(item.price).replace('.', ',');
      el('add').textContent = 'Salvar item';
      el('name').focus();
    };
    remove.textContent = 'Remover';
    remove.onclick = function () { order.items.splice(i, 1); clearLine(); showItems(); };
    row.appendChild(description);
    if (order.status !== 'Encerrado') {
      row.appendChild(edit);
      row.appendChild(remove);
    }
    target.appendChild(row);
  });
  el('total').textContent = (missing ? 'Subtotal dos itens com preço: ' : 'Total: ') + money(total);
}
function decimal(text) {
  return /^\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
}
var searchProducts = bindSearch('productQuery', 'productResults', function (q) {
  return '/api/produtos?q=' + encodeURIComponent(q) +
    (order.supplier && el('only').checked ? '&fornecedor=' + encodeURIComponent(order.supplier[0]) : '');
}, function (row) {
  var detail = 'Interno ' + row[0] + (row[2] ? ' · Barras ' + row[2] : '');
  if (row[3]) { detail = 'Ref. fornecedor ' + row[3] + ' · ' + detail; }
  if (row[4] === false) { detail += ' · Produto inativo'; }
  result(el('productResults'), row[1], detail, function () {
    chosen = {name: row[1], code: row[0], external: row[3]};
    el('name').value = row[1];
    showSales(el('orderSales'), row[0]);
    el('productQuery').value = '';
    searchProducts();
    el('qty').focus();
  });
});
bindSearch('supplierQuery', 'supplierResults', function (q) {
  return '/api/fornecedores?q=' + encodeURIComponent(q);
}, function (row) {
  result(el('supplierResults'), row[2] || row[1], row[0] + ' · ' + row[1] + ' · ' + row[4], function () {
    if (order.supplier && order.supplier[0] !== row[0]) {
      order.items.forEach(function (item) { item.external = ''; });
      clearLine();
      showItems();
    }
    order.supplier = row;
    el('supplierQuery').value = '';
    el('supplierResults').textContent = '';
    showSupplier();
    searchProducts();
  });
});
el('only').onchange = searchProducts;
el('contact').onsubmit = function (event) {
  event.preventDefault();
  var supplier = order.supplier;
  var contact = {supplier: supplier[0], name: val('seller'), phone: val('phone')};
  request('/api/contato', contact, function () {
    supplier[5] = contact.name;
    supplier[6] = contact.phone;
    say('Contato salvo.');
  });
};
el('line').onsubmit = function (event) {
  event.preventDefault();
  var qty = decimal(val('qty'));
  var price = val('price') ? decimal(val('price')) : null;
  var name = val('name');
  if (!name || !(qty > 0 && qty <= 1e7) || (price !== null && !(price >= 0 && price <= 1e7))) {
    say('Confira o nome, a quantidade e o preço.'); return;
  }
  var match = chosen && chosen.name === name;
  var item = {name: name, qty: qty, unit: val('unit'), price: price,
    code: match ? chosen.code : '', external: match ? chosen.external : ''};
  if (editing === null) { order.items.push(item); } else { order.items[editing] = item; }
  clearLine();
  showItems();
  el('saveFeedback').textContent = '';
  say('Item salvo na lista. Salve o pedido para manter as alterações.');
  el('productQuery').focus();
};
function save(status) {
  var feedback = el('saveFeedback');
  if (!order.supplier) {
    feedback.textContent = 'Escolha um fornecedor em Dados do pedido.';
    return;
  }
  if (status !== 'Rascunho' && (val('name') || editing !== null)) {
    feedback.textContent = 'Salve o item que está no formulário antes de concluir.';
    return;
  }
  if (status !== 'Rascunho' && !order.items.length) {
    feedback.textContent = 'Toque em Adicionar item antes de concluir o pedido.';
    return;
  }
  feedback.textContent = 'Salvando pedido…';
  var current = order;
  var payload = {
    id: current.id, supplier: current.supplier, items: current.items, status: status,
    delivery: val('delivery'), payment: val('payment'), notes: val('notes')
  };
  request('/api/pedidos', payload, function (saved) {
    if (current !== order) { return; }
    feedback.textContent = '';
    current.status = saved.status;
    el('orderStatus').textContent = statusLabel(saved);
    if (status === 'Encerrado') {
      savedOrderId = saved.id;
      loadOrders('open', 'Pedido encerrado.');
    } else if (status === 'Em aberto') {
      savedOrderId = saved.id;
      loadOrders('open', 'Pedido concluído e salvo em Pedidos em aberto.');
    } else {
      feedback.textContent = 'Rascunho salvo no computador.';
    }
  }, null, null, function (message) {
    if (current === order) { feedback.textContent = message; }
  });
}
function listOrders() {
  var q = val('historyQuery').toLowerCase();
  var target = el('orders');
  el('backFolders').hidden = !historyFolder;
  el('folderTitle').hidden = !historyFolder;
  el('folderTitle').textContent = historyFolder ? historyFolder[1] : '';
  var visible = savedOrders.filter(function (data) {
    var status = statusLabel(data);
    if (listMode === 'open' && status !== 'Em aberto') { return false; }
    if (historyFolder && data.supplier[0] !== historyFolder[0]) { return false; }
    return (data.supplier.slice(0, 3).join(' ') + ' ' + status).toLowerCase().indexOf(q) !== -1;
  });
  target.textContent = visible.length ? '' : 'Nenhum pedido encontrado.';
  if (listMode === 'history' && !historyFolder) {
    var folders = Object.create(null);
    visible.forEach(function (data) {
      var code = data.supplier[0];
      if (!folders[code]) { folders[code] = {supplier: data.supplier, count: 0}; }
      folders[code].count++;
    });
    Object.keys(folders).sort(function (a, b) {
      return folders[a].supplier[1].localeCompare(folders[b].supplier[1]);
    }).forEach(function (code) {
      var folder = folders[code];
      result(target, folder.supplier[1], folder.count + ' pedido(s)', function () {
        historyFolder = folder.supplier;
        el('historyQuery').value = '';
        listOrders();
      });
    });
    return;
  }
  visible.forEach(function (data) {
    result(target, data.supplier[1], statusLabel(data) + ' · ' + data.updated.slice(0, 10).split('-').reverse().join('/') +
      ' · ' + data.items.length + ' item(ns)', function () { say(''); start(data); });
  });
}
el('historyQuery').oninput = listOrders;
el('draft').onclick = function () { save('Rascunho'); };
el('finish').onclick = function () { save('Em aberto'); };
el('backFolders').onclick = function () {
  historyFolder = null;
  el('historyQuery').value = '';
  listOrders();
};
el('closeOrder').onclick = function () {
  if (window.confirm('Encerrar este pedido e guardar no histórico do fornecedor?')) {
    save('Encerrado');
  }
};
function loadOrders(mode, message) {
  var revision = ++orderRequest;
  historyFolder = null;
  listMode = mode;
  el('openOrders').setAttribute('aria-pressed', String(mode === 'open'));
  el('history').setAttribute('aria-pressed', String(mode === 'history'));
  el('historyQuery').value = '';
  el('orders').textContent = 'Carregando pedidos…';
  showPanel('homePanel', 'home');
  say(message || '');
  request('/api/pedidos', null, function (data) {
    if (revision !== orderRequest || activePanel !== 'homePanel') { return; }
    savedOrders = data;
    listOrders();
  });
}

var searchCatalog = bindSearch('catalogQuery', 'catalogResults', function (q) {
  var resource = catalogMode === 'suppliers' ? 'fornecedores' : 'produtos';
  return '/api/' + resource + '?q=' + encodeURIComponent(q);
}, function (row) {
  var entry = document.createElement('div');
  var title = document.createElement('strong');
  var detail = document.createElement('small');
  entry.className = 'catalog-entry';
  title.textContent = row[1];
  detail.textContent = catalogMode === 'suppliers'
    ? [row[0], row[2], row[4], row[5], row[6] || row[3]].filter(Boolean).join(' · ')
    : 'Código ' + row[0] + (row[2] ? ' · Barras ' + row[2] : '') + (row[4] === false ? ' · Produto inativo' : '');
  entry.appendChild(title);
  entry.appendChild(detail);
  if (catalogMode === 'products') {
    var sales = document.createElement('div');
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Ver giro';
    button.onclick = function () { showSales(sales, row[0]); };
    entry.appendChild(button);
    entry.appendChild(sales);
  }
  el('catalogResults').appendChild(entry);
});

function showCatalog(mode) {
  catalogMode = mode;
  var suppliers = mode === 'suppliers';
  el('catalogTitle').textContent = suppliers ? 'Fornecedores' : 'Produtos';
  el('catalogLabel').textContent = suppliers ? 'Nome, código ou CNPJ' : 'Nome, código interno ou código de barras';
  el('catalogQuery').value = '';
  searchCatalog();
  say('');
  showPanel('catalogPanel', suppliers ? 'browseSuppliers' : 'browseProducts');
}
function formatDate(date) {
  return date.split('-').reverse().join('/');
}

function showSales(target, code) {
  target.textContent = '';
  if (!code) { return; }
  var panel = document.createElement('div');
  panel.textContent = 'Consultando vendas…';
  target.appendChild(panel);
  request('/api/giro?q=' + encodeURIComponent(code), null, function (data) {
    panel.textContent = '';
    var caption = document.createElement('p');
    caption.textContent = data.fim ? 'Vendas até ' + formatDate(data.fim) : 'Nenhum relatório importado.';
    panel.appendChild(caption);
    if (!data.fim) { return; }
    var total = document.createElement('p');
    var buttons = [];
    [7, 14, 21, 30].forEach(function (days) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = days + ' dias';
      button.onclick = function () {
        buttons.forEach(function (other) { other.setAttribute('aria-pressed', String(other === button)); });
        total.textContent = data.totais[days] === undefined
          ? 'Histórico incompleto para ' + days + ' dias.'
          : 'Quantidade vendida: ' + String(data.totais[days]).replace('.', ',');
      };
      buttons.push(button);
      panel.appendChild(button);
    });
    panel.appendChild(total);
    var initial = [30, 21, 14, 7].filter(function (days) { return data.totais[days] !== undefined; })[0] || 7;
    buttons[[7, 14, 21, 30].indexOf(initial)].onclick();
  });
}

el('browseSales').onclick = function () { say(''); showPanel('salesPanel', 'browseSales'); };
el('salesForm').onsubmit = function (event) {
  event.preventDefault();
  var file = el('salesFile').files[0];
  if (!file || !/\.csv$/i.test(file.name)) { say('Selecione o arquivo CSV da Telecon.'); return; }
  say('');
  el('salesSubmit').disabled = true;
  el('salesResult').textContent = 'Importando…';
  request('/api/vendas/importar', {}, function (data) {
    el('salesResult').textContent = 'Importado de ' + formatDate(data.inicio) + ' até ' +
      formatDate(data.fim) + ' · ' + data.itens + ' linhas de itens.';
    el('salesForm').reset();
  }, file, function () {
    el('salesSubmit').disabled = false;
    if (el('salesResult').textContent === 'Importando…') { el('salesResult').textContent = ''; }
  });
};

el('openOrders').onclick = function () { loadOrders('open'); };
el('history').onclick = function () { loadOrders('history'); };
el('home').onclick = function () { loadOrders('open'); };
el('browseSuppliers').onclick = function () { showCatalog('suppliers'); };
el('browseProducts').onclick = function () { showCatalog('products'); };
el('resume').onclick = function () { say(''); showPanel('editor', 'home'); };
el('new').onclick = function () {
  if (order && savedOrderId !== order.id &&
      !window.confirm('Iniciar outro pedido? Salve o rascunho atual se quiser manter as alterações.')) { return; }
  say('');
  start();
};
el('detailsStep').onclick = function () { showStep('details'); };
el('itemsStep').onclick = function () { showStep('items'); };
el('nextStep').onclick = function () { showStep('items'); };
el('summary').onclick = function () {
  if (!order.supplier || !order.items.length) { say('Escolha o fornecedor e adicione os itens.'); return; }
  var lines = ['Pedido de compra · Mercado Arnhold', order.supplier[1], ''];
  order.items.forEach(function (item) {
    lines.push(item.qty + ' ' + item.unit + ' · ' + item.name + (item.external ? ' (ref. ' + item.external + ')' : '') +
      (item.price === null ? '' : ' · ' + money(item.price) + '/' + item.unit));
  });
  if (val('delivery')) { lines.push('Entrega: ' + val('delivery').split('-').reverse().join('/')); }
  if (val('payment')) { lines.push('Pagamento: ' + val('payment')); }
  if (val('notes')) { lines.push(val('notes')); }
  el('summaryText').value = lines.join('\n');
  el('summaryLabel').hidden = false;
  el('summaryText').focus();
  el('summaryText').select();
};
loadOrders('open');
