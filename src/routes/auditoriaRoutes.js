const express = require('express');
const db = require('../db');
const enviarResposta = require ('../xmlAdapter');

const router = express.Router();


// Função que monta o cabeçalho da referência
function montarMetadadosEscopo(auditoria) {
    return {
        fonte: 'SINAPI / CAIXA',
        especialidade: "Serviços de Pintura (Material + Mão de Obra)",
        uf: auditoria.uf,
        mes_referencia: auditoria.mes_referencia,
        regime: auditoria.regime === 'CCD' ? 'Com Desoneração' : 'Sem Desoneração'    
    };
}

// Função central de cálculo
function calcularAuditoria(itensEntrada, mapaSinapi, bdiPercentual, toleranciaPercentual){
    const fatorBdi = 1 + Number(bdiPercentual) / 100;
    const tol = Number(toleranciaPercentual);
    let totalInformado = 0;
    let totalReferencia = 0;

    const itensProcessados = itensEntrada.map((item) => {
        const codigo = String(item.codigo_sinapi).trim();
        const qtd = Number(item.quantidade);
        const precoInf = Number(item.preco_unitario_cobrado ?? item.preco_unitario_informado ?? item.preco_unitario);
        totalInformado += qtd * precoInf;

        const ref = mapaSinapi.get(codigo);
        if (!ref) {
            return {
                id: item.id,
                codigo_sinapi: codigo,
                descricao_informada: item.descricao || "Não Informada",
                quantidade: qtd,
                preco_unitario_informado: precoInf,
                preco_unitario_referencia: null,
                diferenca_percentual: null,
                status: 'CODIGO_NAO_ENCONTRADO'
            };
        }

        const precoRefComBdi = Number((ref.custo_unitario * fatorBdi).toFixed(2));
        totalReferencia += qtd * precoRefComBdi;

        const diffPerc = Number ((((precoInf - precoRefComBdi) / precoRefComBdi) * 100).toFixed(2));
        let status = 'CONFORME';
        if (diffPerc > tol) status = 'SOBREPRECO';
        else if (diffPerc < -tol) status = 'SUBPRECO';

        return {
            id: item.id,
            codigo_sinapi: codigo,
            descricao_informada: item.descricao || ref.descricao,
            quantidade: qtd,
            preco_unitario_informado: precoInf,
            preco_unitario_referencia: precoRefComBdi,
            diferenca_percentual: diffPerc,
            status
        };
    });

    return {
        itensProcessados,
        totalInformado: Number(totalInformado.toFixed(2)),
        totalReferencia: Number(totalReferencia.toFixed(2)),
        divergenciaTotal: Number((totalInformado - totalReferencia).toFixed(2))
    };
}

// Buscar preços no MySQL
async function buscarMapaPrecos(codigos, uf, mes_referencia, regime) {
    const refs = await db('composicoes as c')
        .join('composicoes_precos as p', 'c.codigo', 'p.codigo_sinapi')
        .whereIn('c.codigo', codigos)
        .andWhere({'p.uf': uf, 'p.mes_referencia': mes_referencia, 'p.regime': regime })
        .select('c.codigo', 'c.descricao', 'p.custo_unitario');

    return new Map(refs.map((r) => [String(r.codigo), r]));
}

// POST /api/auditorias
router.post('/', async (req, res) => {
    try {
        const {
            titulo_obra,
            uf = 'RS',
            mes_referencia = '2026-10',
            regime = 'CSD',
            bdi_percentual = 0,
            tolerancia_percentual = 5,
            itens
        } = req.body;

        if (!titulo_obra || !Array.isArray(itens) || itens.length === 0) {
            return res.status(400).json({ erro: 'Informe o título da obra e ao menos um, serviço de pintura.'});
        }

        const codigos = itens.map((i) => String(i.codigo_sinapi).trim());
        const mapaSinapi = await buscarMapaPrecos(codigos, uf.toUpperCase(), mes_referencia, regime.toUpperCase());

        const { itensProcessados, totalInformado, totalReferencia, divergenciaTotal} = 
            calcularAuditoria(itens, mapaSinapi, bdi_percentual, tolerancia_percentual);

        const auditoriaId = await db.transaction(async (trx) => {
      const [id] = await trx('auditorias').insert({
        titulo_obra,
        uf: uf.toUpperCase(),
        mes_referencia,
        regime: regime.toUpperCase(),
        bdi_aplicado: Number(bdi_percentual),
        tolerancia_percentual: Number(tolerancia_percentual),
        total_informado: totalInformado,
        total_referencia: totalReferencia,
        divergencia_total: divergenciaTotal
      });

      const linhasItens = itensProcessados.map(({ id: _ignorar, ...resto }) => ({
        ...resto,
        auditoria_id: id
      }));
      await trx('auditoria_itens').insert(linhasItens);
      return id;
    });

    const auditoria = await db('auditorias').where({ id: auditoriaId }).first();
    const itensSalvos = await db('auditoria_itens').where({ auditoria_id: auditoriaId });

    return enviarResposta(req, res, 201, 'relatorio_auditoria', {
      escopo_referencia: montarMetadadosEscopo(auditoria),
      ...auditoria,
      itens: itensSalvos
    });
} catch (err) {
    console.error('Erro ao processar auditoria:', err);
    return res.status(500).json({
      erro: 'Erro ao processar auditoria.',
      detalhe: err.sqlMessage || err.message
    });
  }
});

// GET /api/auditorias
router.get('/', async (req, res) => {
  const auditorias = await db('auditorias').orderBy('criado_em', 'desc');
  return enviarResposta(req, res, 200, 'auditorias', { auditorias });
});

// GET /api/auditorias/:id
router.get('/:id', async (req, res) => {
  const auditoria = await db('auditorias').where({ id: req.params.id }).first();
  if (!auditoria) {
    return res.status(404).json({ erro: 'Auditoria não encontrada.' });
  }

  const itens = await db('auditoria_itens').where({ auditoria_id: auditoria.id });
  const querXml =
    req.query?.formato?.toLowerCase() === 'xml' ||
    (req.headers.accept && req.headers.accept.includes('application/xml'));

  const payload = querXml
    ? { escopo_referencia: montarMetadadosEscopo(auditoria), ...auditoria, itens: { item: itens } }
    : { escopo_referencia: montarMetadadosEscopo(auditoria), ...auditoria, itens };

  return enviarResposta(req, res, 200, 'relatorio_auditoria', payload);
});

// PUT /api/auditorias/:id
router.put('/:id', async (req, res) => {
  try {
    const existente = await db('auditorias').where({ id: req.params.id }).first();
    if (!existente) {
      return res.status(404).json({ erro: 'Auditoria não encontrada.' });
    }

    const itensAtuais = await db('auditoria_itens').where({ auditoria_id: existente.id });
    const titulo_obra = req.body.titulo_obra || existente.titulo_obra;
    const bdi_percentual = req.body.bdi_percentual ?? existente.bdi_aplicado;
    const tolerancia_percentual = req.body.tolerancia_percentual ?? existente.tolerancia_percentual;

    const codigos = itensAtuais.map((i) => i.codigo_sinapi);
    const mapaSinapi = await buscarMapaPrecos(
      codigos,
      existente.uf,
      existente.mes_referencia,
      existente.regime
    );

    const entrada = itensAtuais.map((i) => ({
      id: i.id,
      codigo_sinapi: i.codigo_sinapi,
      descricao: i.descricao_informada,
      quantidade: i.quantidade,
      preco_unitario: i.preco_unitario_informado
    }));

    const { itensProcessados, totalInformado, totalReferencia, divergenciaTotal } =
      calcularAuditoria(entrada, mapaSinapi, bdi_percentual, tolerancia_percentual);

    await db.transaction(async (trx) => {
      await trx('auditorias').where({ id: existente.id }).update({
        titulo_obra,
        bdi_aplicado: Number(bdi_percentual),
        tolerancia_percentual: Number(tolerancia_percentual),
        total_informado: totalInformado,
        total_referencia: totalReferencia,
        divergencia_total: divergenciaTotal
      });

      for (const item of itensProcessados) {
        await trx('auditoria_itens').where({ id: item.id }).update({
          preco_unitario_referencia: item.preco_unitario_referencia,
          diferenca_percentual: item.diferenca_percentual,
          status: item.status
        });
      }
    });

    const atualizada = await db('auditorias').where({ id: existente.id }).first();
    const itensAtualizados = await db('auditoria_itens').where({ auditoria_id: existente.id });

    return enviarResposta(req, res, 200, 'relatorio_auditoria', {
      escopo_referencia: montarMetadadosEscopo(atualizada),
      ...atualizada,
      itens: itensAtualizados
    });
  } catch (err) {
    return res.status(500).json({ erro: 'Erro ao recalcular auditoria.' });
  }
});

// DELETE /api/auditorias/:id
router.delete('/:id', async (req, res) => {
  const deletados = await db('auditorias').where({ id: req.params.id }).del();
  if (!deletados) {
    return res.status(404).json({ erro: 'Auditoria não encontrada.' });
  }
  return res.status(200).json({ mensagem: `Auditoria #${req.params.id} excluída com sucesso.` });
});

module.exports = router;