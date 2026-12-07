const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const db = require('../db');
const enviarResposta = require('../xmlAdapter');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage()});

function extrairFiltroReferencia(query){
    return {
        uf: (query.uf || 'RS').toUpperCase(),
        mes_referencia: query.mes_referencia || '2026-10',
        regime: (query.regime || 'CSD').toUpperCase()
    };
}

// GET
router.get('/referencias', async (req, res) => {
    const referencias = await db('composicoes_precos')
        .select('uf', 'mes_referencia', 'regime')
        .count('id as total_itens')
        .groupBy('uf', 'mes_referencia', 'regime')
        .orderBy([
            { column: 'mes_referencia', order: 'desc'},
            { column: 'uf', order: 'asc'},
            { column: 'regime', order: 'asc'}
        ]);

    return enviarResposta(req, res, 200, 'referencias', { referencias });
});

router.get('/grupos', async (req, res) => {
    const ref = extrairFiltroReferencia(req.query);
    const rows = await db('composicoes as c')
        .join('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
        .where({ 'p.uf': ref.uf, 'p.mes_referencia': ref.mes_referencia, 'p.regime': ref.regime })
        .distinct('c.grupo')
        .orderBy('c.grupo', 'asc');

        return enviarResposta(req, res, 200, 'grupos', { grupos: rows.map((r) => r.grupo) });
});

router.get('/etapas', async (req, res) => {
    const ref = extrairFiltroReferencia(req.query);
    const query = db('composicoes as c')
        .join('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
        .where({ 'p.uf': ref.uf, 'p.mes_referencia': ref.mes_referencia, 'p.regime': ref.regime })
        .distinct('c.etapa')
        .orderBy('c.etapa', 'asc');

    if (req.query.grupo) query.where('c.grupo', req.query.grupo);
    const rows = await query;
    return enviarResposta(req, res, 200, 'etapas', { etapas: rows.map((r) => r.etapa) });
});

router.get('/demaos', async (req, res) => {
    const ref = extrairFiltroReferencia(req.query);
    const query = db('composicoes as c')
        .join('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
        .where({ 'p.uf': ref.uf, 'p.mes_referencia': ref.mes_referencia, 'p.regime': ref.regime })
        .distinct('c.demaos')
        .orderBy('c.demaos', 'asc');

    if (req.query.grupo) query.where('c.grupo', req.query.grupo);
    if (req.query.etapa) query.where('c.etapa', req.query.etapa);
    const rows = await query;
    return enviarResposta(req, res, 200, 'demaos', { demaos: rows.map((r) => r.demaos) });
});

router.get('/:codigo', async (req, res) => {
  try {
    const { uf, mes_referencia, regime } = extrairFiltroReferencia(req.query);

    const composicao = await db('composicoes as c')
      .innerJoin('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
      .select(
        'c.codigo',
        'c.grupo',
        'c.etapa',
        'c.demaos',
        'c.descricao',
        'c.unidade',
        'p.custo_unitario',
        'p.percentual_as',
        'p.uf',
        'p.mes_referencia',
        'p.regime'
      )
      .where('c.codigo', req.params.codigo)
      .andWhere('p.uf', uf)
      .andWhere('p.mes_referencia', mes_referencia)
      .andWhere('p.regime', regime)
      .first();

    if (!composicao) {
      return enviarResposta(req, res, 404, 'erro', {
        erro: 'Composição SINAPI não encontrada para esta referência.'
      });
    }

    return enviarResposta(req, res, 200, 'composicao', { composicao });
  } catch (err) {
    return enviarResposta(req, res, 500, 'erro', { erro: err.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const {
      uf,
      mes_referencia,
      regime,
      grupo,
      etapa,
      demaos,
      descricao
    } = req.query;

    const query = db('composicoes as c')
      .innerJoin('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
      .select(
        'c.*',
        'p.custo_unitario',
        'p.uf',
        'p.mes_referencia',
        'p.regime'
      )
      .orderBy([
        { column: 'c.grupo', order: 'asc' },
        { column: 'c.etapa', order: 'asc' },
        { column: 'c.codigo', order: 'asc' }
      ])
      .limit(160);

    if (uf) query.where('p.uf', uf);
    if (mes_referencia) query.where('p.mes_referencia', 'like', `${mes_referencia}%`);
    if (regime) query.where('p.regime', regime);
    if (grupo) query.where('c.grupo', grupo);
    if (etapa) query.where('c.etapa', etapa);
    if (demaos) query.where('c.demaos', demaos);
    if (descricao) {
      query.where(function () {
        this.where('c.descricao', 'like', `%${descricao}%`)
          .orWhere('c.codigo', 'like', `%${descricao}%`);
      });
    }

    const dados = await query;
    return enviarResposta(req, res, 200, 'composicoes', { composicoes: dados });  } catch (err) {
    console.error('Erro ao consultar SINAPI:', err);
    return res.status(500).json({
      erro: 'Erro ao consultar composições SINAPI.',
      detalhe: err.sqlMessage || err.message
    });
  }
});

// POST
router.post('/importar', upload.single('arquivo'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ erro: 'Envie o arquivo .xlsx oficial do SINAPI.' });
    }

    const uf = (req.body.uf || 'RS').toUpperCase().trim();
    const mes_referencia = (req.body.mes_referencia || '').trim();
    const regime = (req.body.regime || 'CSD').toUpperCase().trim();

    if (!/^\d{4}-\d{2}$/.test(mes_referencia)) {
      return res.status(400).json({ erro: 'Informe o mês de referência no formato AAAA-MM (ex: 2026-11).' });
    }

    // 1. Abre a planilha e seleciona a aba do regime ('CSD' ou 'CCD')
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[regime];

    if (!sheet || !sheet['!ref']) {
      return res.status(400).json({ erro: `Aba '${regime}' não encontrada na planilha.` });
    }

    const range = XLSX.utils.decode_range(sheet['!ref']);

    // 2. Localiza a coluna da UF na linha 8 (cabeçalho de estados da planilha CAIXA)
    let colUf = -1;
    for (let c = 4; c <= range.e.c; c++) {
      const cellUf = sheet[XLSX.utils.encode_cell({ r: 8, c })];
      if (cellUf && String(cellUf.v).trim().toUpperCase() === uf) {
        colUf = c;
        break;
      }
    }

    if (colUf === -1) {
      return res.status(400).json({ erro: `UF '${uf}' não encontrada na planilha.` });
    }

    // 3. Carrega os códigos de pintura cadastrados no banco para filtrar apenas eles
    const catalogo = await db('composicoes').select('codigo');
    const codigosPintura = new Set(catalogo.map((item) => String(item.codigo).trim()));
    const lote = [];

    // 4. Percorre as linhas de composições (a partir da linha 10)
    for (let r = 10; r <= range.e.r; r++) {
      const cellCod = sheet[XLSX.utils.encode_cell({ r, c: 1 })];
      if (!cellCod) continue;

      // Na planilha da CAIXA, o código vem dentro da fórmula HYPERLINK (cell.f), pois cell.v vale 0
      const textoCod = cellCod.f ? String(cellCod.f) : String(cellCod.v ?? '');
      const matches = textoCod.match(/\d{4,6}/g);
      const codigo = matches ? matches[matches.length - 1] : '';

      if (!codigosPintura.has(codigo)) continue;

      const cellCusto = sheet[XLSX.utils.encode_cell({ r, c: colUf })];
      const cellAs = sheet[XLSX.utils.encode_cell({ r, c: colUf + 1 })];

      const custo = typeof cellCusto?.v === 'number' ? cellCusto.v : NaN;
      if (!Number.isFinite(custo) || custo <= 0) continue;

      const percAs = typeof cellAs?.v === 'number' ? cellAs.v : 0;

      lote.push({
        codigo_sinapi: codigo,
        uf,
        mes_referencia,
        regime,
        custo_unitario: Number(custo.toFixed(2)),
        percentual_as: Number(percAs.toFixed(4))
      });
    }

    if (lote.length === 0) {
      return res.status(400).json({
        erro: `Nenhum serviço de pintura com preço válido encontrado para ${uf} (${regime}).`
      });
    }

    // 5. Insere ou atualiza os preços no MySQL (UPSERT)
    await db('composicoes_precos')
      .insert(lote)
      .onConflict(['codigo_sinapi', 'uf', 'mes_referencia', 'regime'])
      .merge();

    return enviarResposta(req, res, 200, 'importacao_sinapi', {
      mensagem: 'Base mensal SINAPI importada/atualizada com sucesso.',
      uf,
      mes_referencia,
      regime,
      total_itens_importados: lote.length
    });
  } catch (err) {
    return res.status(500).json({ erro: 'Falha ao processar a planilha .xlsx: ' + err.message });
  }
});

module.exports = router;