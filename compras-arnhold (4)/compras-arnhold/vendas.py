import csv
import datetime as dt
import io
import re
from collections import Counter
from decimal import Decimal

PERIODOS = (7, 14, 21, 30)
LIMITE = 80 * 1024 * 1024

def criar_tabelas(conn):
    conn.execute('CREATE TABLE IF NOT EXISTS dias_vendas (dia TEXT PRIMARY KEY)')
    conn.execute('''CREATE TABLE IF NOT EXISTS vendas_diarias (
        dia TEXT, codigo TEXT, quantidade INTEGER, PRIMARY KEY (codigo, dia))''')
    conn.execute('CREATE INDEX IF NOT EXISTS vendas_por_dia ON vendas_diarias(dia)')

def ler_relatorio(raw):
    try:
        texto = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        texto = raw.decode('cp1252')
    totais = Counter()
    dia = None
    periodo = None
    itens = 0
    for numero, linha in enumerate(csv.reader(io.StringIO(texto), strict=True), 1):
        if not linha:
            continue
        if len(linha) < 4 or linha[0] != 'Vendas Analítico':
            raise ValueError('Selecione o CSV Vendas Analítico da Telecon.')
        if periodo is None:
            datas = re.findall(r'\d{2}/\d{2}/\d{4}', linha[2])
            if 'Data Entre' not in linha[2] or len(datas) != 2:
                raise ValueError('Exporte o relatório com o filtro Data → Entre.')
            periodo = [dt.datetime.strptime(x, '%d/%m/%Y').date() for x in datas]
            if not 0 <= (periodo[1] - periodo[0]).days <= 365:
                raise ValueError('Confira as datas do relatório.')
        i = 4
        if linha[i:i+2] == ['Cupom', 'Data']:
            dia = dt.datetime.strptime(linha[11].split()[0], '%d/%m/%y').date()
            i = linha.index('V. Unit.', 12) + 2
        campos = linha[i:i+8]
        if (len(campos) != 8 or not campos[0].isdigit() or not campos[1].isascii()
                or not campos[1].isdigit() or not re.fullmatch(r'-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,3})?', campos[5].strip())
                or dia is None or not periodo[0] <= dia <= periodo[1]):
            raise ValueError(f'Não consegui reconhecer o item de venda da linha {numero}.')
        qtd = Decimal(campos[5].replace('.', '').replace(',', '.'))
        totais[dia.isoformat(), campos[1].lstrip('0') or '0'] += int(qtd * 1000)
        itens += 1
    if not itens:
        raise ValueError('O relatório está vazio.')
    inicio, fim = periodo
    dias = [(inicio + dt.timedelta(days=i)).isoformat() for i in range((fim-inicio).days+1)]
    return dias, totais, itens

def importar(conn, raw):
    dias, totais, itens = ler_relatorio(raw)
    conn.execute('DELETE FROM vendas_diarias WHERE dia BETWEEN ? AND ?', (dias[0], dias[-1]))
    conn.executemany('INSERT OR IGNORE INTO dias_vendas VALUES (?)', ((dia,) for dia in dias))
    conn.executemany('INSERT INTO vendas_diarias VALUES (?, ?, ?)',
                     ((dia, codigo, qtd) for (dia, codigo), qtd in totais.items()))
    return {'inicio': dias[0], 'fim': dias[-1], 'itens': itens}

def consultar(conn, codigo):
    dias = [dia for (dia,) in conn.execute('SELECT dia FROM dias_vendas ORDER BY dia DESC LIMIT 30')]
    fim = dt.date.fromisoformat(dias[0]) if dias else None
    totais = {}
    for dias_periodo in PERIODOS:
        if len(dias) < dias_periodo:
            continue
        inicio = (fim - dt.timedelta(days=dias_periodo - 1)).isoformat()
        if dias[dias_periodo - 1] == inicio:
            total, = conn.execute('SELECT COALESCE(SUM(quantidade), 0) FROM vendas_diarias WHERE codigo=? AND dia BETWEEN ? AND ?',
                                  (codigo, inicio, dias[0])).fetchone()
            totais[dias_periodo] = total / 1000
    return {'fim': dias[0] if dias else None, 'totais': totais}
