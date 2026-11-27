import vendas
import csv
import datetime
import json
import math
import os
import re
import secrets
import sqlite3
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
DB = ROOT / 'compras.sqlite3'
TOKEN = secrets.token_urlsafe(24)

def rows(name):
    with (ROOT / 'dados' / (name + '.csv')).open(encoding='latin1', newline='') as file:
        yield from csv.reader(file)

def normal(value):
    return ''.join(c for c in unicodedata.normalize('NFD', value.lower()) if not unicodedata.combining(c))

suppliers = {}
products = []
links = {}
for row in rows('listagem fornecedores'):
    code, name, alias, phone, tax_id = row[10:15]
    code = code.replace('.', '')
    suppliers[code] = [code, name, alias, phone, tax_id]
catalog = {}
catalog_links = set()
with (ROOT / 'dados' / 'catalogo-geral.csv').open(encoding='utf-8', newline='') as file:
    for row in csv.DictReader(file):
        code = row['codigo']
        product = [code, row['descricao'], row['barras'], '', row['ativo'] == 'Sim']
        if code not in catalog or (product[4] and not catalog[code][4]):
            catalog[code] = product
        supplier = row['fornecedor']
        if supplier.isdecimal():
            catalog_links.add((supplier, code))
            suppliers.setdefault(supplier, [supplier, row['nome_fornecedor'] or supplier, '', '', ''])
products = list(catalog.values())
linked = set()
for row in rows('produtos por fornecedor'):
    i = 4
    if row[i].startswith('Fornecedor:'):
        supplier = re.match(r'Fornecedor:\s*([\d.]+)', row[i])[1].replace('.', '')
        i += 1
        if row[i] == 'Código':
            i += 11
    code, barcode, external, name = row[i:i+4]
    status = catalog[code][4] if code in catalog else None
    links.setdefault(supplier, []).append([code, name, barcode, external, status])
    linked.add((supplier, code))

for supplier, code in sorted(catalog_links - linked):
    links.setdefault(supplier, []).append(catalog[code])

with sqlite3.connect(DB) as conn:
    vendas.criar_tabelas(conn)
    conn.execute("CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
    conn.execute("CREATE TABLE IF NOT EXISTS contacts (supplier TEXT PRIMARY KEY, name TEXT, phone TEXT)")

def search(records, query, fields, exact_fields):
    q = normal(query.strip())
    if not q:
        return []
    words = q.split()
    matches = []
    for record in records:
        values = [normal(record[i]) for i in fields]
        if all(any(word in value for value in values) for word in words):
            exact = any(normal(record[i]) == q for i in exact_fields)
            matches.append((not exact, record))
    matches.sort(key=lambda entry: entry[0])
    return [record for _, record in matches[:35]]

class Handler(BaseHTTPRequestHandler):
    def send(self, data, kind, status=200):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def json(self, data, status=200):
        self.send(json.dumps(data, ensure_ascii=False).encode(), 'application/json; charset=utf-8', status)

    def do_GET(self):
        url = urlsplit(self.path)
        params = parse_qs(url.query)
        q = params.get('q', [''])[0][:120]
        supplier = params.get('fornecedor', [''])[0]
        if url.path == '/':
            self.send((ROOT / 'index.html').read_text(encoding='utf-8').replace('__TOKEN__', TOKEN).encode(), 'text/html; charset=utf-8')
        elif url.path in ('/app.js', '/style.css'):
            self.send((ROOT / url.path[1:]).read_bytes(), 'text/javascript; charset=utf-8' if url.path.endswith('.js') else 'text/css; charset=utf-8')
        elif url.path == '/api/fornecedores':
            results = search(suppliers.values(), q, range(5), (0, 4))
            with sqlite3.connect(DB) as conn:
                contacts = {code: [name, phone] for code, name, phone in conn.execute('SELECT * FROM contacts')}
            self.json([row + contacts.get(row[0], ['', '']) for row in results])
        elif url.path == '/api/produtos':
            records = links.get(supplier, []) if supplier else products
            self.json(search(records, q, range(4), (3, 0, 2)))
        elif url.path == '/api/giro':
            with sqlite3.connect(DB) as conn:
                self.json(vendas.consultar(conn, q))
        elif url.path == '/api/pedidos':
            with sqlite3.connect(DB) as conn:
                self.json([json.loads(row[0]) for row in conn.execute('SELECT body FROM orders ORDER BY rowid DESC')])
        else:
            self.json({'erro': 'Página não encontrada.'}, 404)

    def do_POST(self):
        if self.headers.get('X-Compras') != TOKEN:
            return self.json({'erro': 'Reabra a página e tente novamente.'}, 403)
        if self.path == '/api/vendas/importar':
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= vendas.LIMITE:
                    return self.json({'erro': 'Selecione um CSV de até 80 MB.'}, 400)
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValueError('O envio do arquivo foi interrompido.')
                with sqlite3.connect(DB, timeout=20) as conn:
                    resultado = vendas.importar(conn, raw)
                return self.json(resultado)
            except (ValueError, csv.Error, IndexError, OverflowError):
                return self.json({'erro': 'CSV inválido. Confira o relatório Vendas Analítico e o filtro Data → Entre.'}, 400)
            except sqlite3.Error:
                return self.json({'erro': 'Não foi possível gravar a importação. Tente novamente.'}, 503)
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 1048576:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if self.path == '/api/contato':
                code = data['supplier']
                if code not in suppliers:
                    raise ValueError()
                with sqlite3.connect(DB) as conn:
                    conn.execute('INSERT OR REPLACE INTO contacts VALUES (?, ?, ?)', (code, data['name'][:120], data['phone'][:60]))
                return self.json({'ok': True})
            if self.path != '/api/pedidos' or data['supplier'][0] not in suppliers:
                raise ValueError()
            if not re.fullmatch(r'[a-z0-9-]{5,100}', data['id']) or data['status'] not in ('Rascunho', 'Em aberto', 'Pedido feito', 'Encerrado'):
                raise ValueError()
            if not isinstance(data['items'], list) or (data['status'] != 'Rascunho' and not data['items']):
                raise ValueError()
            for item in data['items']:
                if not item['name'].strip() or not math.isfinite(item['qty']) or not 0 < item['qty'] <= 1e7:
                    raise ValueError()
                if item['price'] is not None and not 0 <= item['price'] <= 1e7:
                    raise ValueError()
            data['updated'] = datetime.datetime.now().isoformat(timespec='minutes')
            with sqlite3.connect(DB) as conn:
                conn.execute('BEGIN IMMEDIATE')
                existing = conn.execute('SELECT body FROM orders WHERE id=?', (data['id'],)).fetchone()
                previous = json.loads(existing[0]) if existing else {}
                if previous.get('status') == 'Encerrado':
                    if data['status'] == 'Encerrado':
                        return self.json(previous)
                    return self.json({'erro': 'Este pedido já está encerrado.'}, 409)
                if data['status'] == 'Encerrado' and previous.get('status') not in ('Em aberto', 'Pedido feito'):
                    return self.json({'erro': 'Conclua o pedido antes de encerrar.'}, 409)
                conn.execute('INSERT INTO orders VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',
                             (data['id'], json.dumps(data, ensure_ascii=False)))
            self.json(data)
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            self.json({'erro': 'Confira o fornecedor e os dados do pedido.'}, 400)

if __name__ == '__main__':
    host = '0.0.0.0' if '--rede' in os.sys.argv else '127.0.0.1'
    port = 8085
    print(f'Compras Arnhold · http://localhost:{port}', flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
