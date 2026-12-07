const express = require('express');
const router = express.Router();
const db = require('../db');

// Helper compatible con db.js ya sea que exporte pool directo, { pool, query } o solo { query }
const ejecutarConDB = async (fn) => {
  const poolReal = typeof db.connect === 'function' ? db : (db.pool && typeof db.pool.connect === 'function' ? db.pool : null);
  if (poolReal) {
    const client = await poolReal.connect();
    try {
      await client.query('BEGIN');
      const res = await fn(client);
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  return await fn(db);
};

// 1. SINCRONIZAR CLAVES_2.csv (11 columnas sin rct/cct, o 16 columnas clásico)
router.post('/sync-claves', async (req, res) => {
  const { claves = [] } = req.body;
  if (!Array.isArray(claves) || claves.length === 0) {
    return res.status(400).json({ error: 'No llegaron claves para sincronizar.' });
  }

  try {
    const procesadas = await ejecutarConDB(async (client) => {
      let count = 0;
      for (const c of claves) {
        const clave = String(c.clave || '').trim().toUpperCase();
        if (!clave) continue;

        const esDoble = Boolean(c.onda2_ideal || c.entretapa_ideal || clave.includes('Z'));
        const onda = esDoble
          ? (clave.includes('CE') ? 'CE' : 'CB')
          : (clave.includes('E') ? 'E' : clave.includes('B') ? 'B' : 'C');

        const gramTotal =
          (Number(c.liner_ext_gramaje) || 0) +
          (Number(c.onda1_gramaje) || 0) +
          (Number(c.liner_int_gramaje) || 0) +
          (Number(c.onda2_gramaje) || 0) +
          (Number(c.entretapa_gramaje) || 0);

        await client.query(
          `INSERT INTO corrugadora_claves_material (
            clave, onda, es_doble_onda,
            liner_ext_ideal, liner_ext_gramaje,
            medium_ideal, onda1_gramaje,
            liner_int_ideal, liner_int_gramaje,
            onda2_ideal, onda2_gramaje,
            entretapa_ideal, entretapa_gramaje,
            gramaje_total_teorico, activo
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true)
          ON CONFLICT (clave) DO UPDATE SET
            onda = EXCLUDED.onda,
            es_doble_onda = EXCLUDED.es_doble_onda,
            liner_ext_ideal = EXCLUDED.liner_ext_ideal,
            liner_ext_gramaje = EXCLUDED.liner_ext_gramaje,
            medium_ideal = EXCLUDED.medium_ideal,
            onda1_gramaje = EXCLUDED.onda1_gramaje,
            liner_int_ideal = EXCLUDED.liner_int_ideal,
            liner_int_gramaje = EXCLUDED.liner_int_gramaje,
            onda2_ideal = EXCLUDED.onda2_ideal,
            onda2_gramaje = EXCLUDED.onda2_gramaje,
            entretapa_ideal = EXCLUDED.entretapa_ideal,
            entretapa_gramaje = EXCLUDED.entretapa_gramaje,
            gramaje_total_teorico = EXCLUDED.gramaje_total_teorico,
            activo = true`,
          [
            clave, onda, esDoble,
            c.liner_ext_ideal || null, Number(c.liner_ext_gramaje) || 0,
            c.medium_ideal || null, Number(c.onda1_gramaje) || 0,
            c.liner_int_ideal || null, Number(c.liner_int_gramaje) || 0,
            c.onda2_ideal || null, Number(c.onda2_gramaje) || 0,
            c.entretapa_ideal || null, Number(c.entretapa_gramaje) || 0,
            gramTotal
          ]
        );
        count++;
      }
      return count;
    });

    res.json({ ok: true, mensaje: `CLAVES sincronizadas: ${procesadas} registros.` });
  } catch (err) {
    res.status(500).json({ error: 'Error en sync-claves: ' + err.message });
  }
});

// 2. SINCRONIZAR REGISTROS.csv (Catálogo Oficial con Nombre y Apellido)
router.post('/sync-catalogo', async (req, res) => {
  const { papeles = [] } = req.body;
  if (!Array.isArray(papeles) || papeles.length === 0) {
    return res.status(400).json({ error: 'No llegaron papeles de catálogo.' });
  }

  try {
    const procesados = await ejecutarConDB(async (client) => {
      let count = 0;
      for (const p of papeles) {
        const codigo = String(p.codigo || '').trim();
        if (!codigo || codigo === '\\--' || codigo === '--') continue;

        await client.query(
          `INSERT INTO corrugadora_catalogo_papeles (
            codigo, nombre, gramaje, tipo_papel, fabricante, proveedor, precio_kg, actualizado_en
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
          ON CONFLICT (codigo) DO UPDATE SET
            nombre = EXCLUDED.nombre,
            gramaje = EXCLUDED.gramaje,
            tipo_papel = EXCLUDED.tipo_papel,
            fabricante = EXCLUDED.fabricante,
            proveedor = EXCLUDED.proveedor,
            precio_kg = EXCLUDED.precio_kg,
            actualizado_en = NOW()`,
          [
            codigo,
            String(p.nombre || '').trim(),
            Number(p.gramaje) || 0,
            String(p.tipo_papel || '').trim(),
            String(p.fabricante || '').trim(),
            String(p.proveedor || '').trim(),
            Number(p.precio_kg) || 0
          ]
        );
        count++;
      }
      return count;
    });

    res.json({ ok: true, mensaje: `REGISTROS (Catálogo) sincronizado: ${procesados} papeles.` });
  } catch (err) {
    res.status(500).json({ error: 'Error en sync-catalogo: ' + err.message });
  }
});

// 3. SINCRONIZAR RECETAS.csv (Fórmulas ORIGINAL y ALTERNATIVO)
router.post('/sync-recetas', async (req, res) => {
  const { recetas = [] } = req.body;
  if (!Array.isArray(recetas) || recetas.length === 0) {
    return res.status(400).json({ error: 'No llegaron recetas.' });
  }

  try {
    const insertadas = await ejecutarConDB(async (client) => {
      await client.query('DELETE FROM corrugadora_recetas_formulas');
      let count = 0;
      for (const r of recetas) {
        const clave = String(r.clave || '').trim().toUpperCase();
        if (!clave) continue;

        await client.query(
          `INSERT INTO corrugadora_recetas_formulas (
            clave, formula_tipo, es_doble_onda, liner_ext, onda_1, entretapa, onda_2, liner_int, actualizado_en
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
          [
            clave,
            String(r.formula_tipo || 'ORIGINAL').trim().toUpperCase(),
            Boolean(r.es_doble_onda),
            r.liner_ext || null,
            r.onda_1 || null,
            r.entretapa || null,
            r.onda_2 || null,
            r.liner_int || null
          ]
        );
        count++;
      }
      return count;
    });

    res.json({ ok: true, mensaje: `RECETAS sincronizadas: ${insertadas} fórmulas.` });
  } catch (err) {
    res.status(500).json({ error: 'Error en sync-recetas: ' + err.message });
  }
});

// 4. SINCRONIZAR MACRO_BOBINAS.csv (Stock real agrupado por Papel + Ancho con Nombre y Apellido)
router.post('/sync-bobinas', async (req, res) => {
  const { bobinas = [] } = req.body;
  if (!Array.isArray(bobinas) || bobinas.length === 0) {
    return res.status(400).json({ error: 'No llegaron bobinas.' });
  }

  try {
    const insertados = await ejecutarConDB(async (client) => {
      const { rows: catRows } = await client.query(
        'SELECT codigo, nombre, tipo_papel, fabricante, gramaje, precio_kg FROM corrugadora_catalogo_papeles'
      );
      const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const mapaNombreACodigo = new Map();
      const mapaFirmaACodigo = new Map();

      for (const c of catRows) {
        if (c.nombre) mapaNombreACodigo.set(norm(c.nombre), c);
        const firma = `${norm(c.tipo_papel)}__${norm(c.fabricante)}__${Math.round(Number(c.gramaje) || 0)}`;
        if (!mapaFirmaACodigo.has(firma)) mapaFirmaACodigo.set(firma, c);
      }

      const grupos = new Map();
      for (const b of bobinas) {
        const nombre = String(b.papel || '').trim();
        const ancho = Math.round(Number(b.ancho_mm) || 0);
        const peso = Number(b.peso_kg) || 0;
        if (!nombre || ancho <= 0 || peso <= 0) continue;

        const key = `${nombre.toLowerCase()}__${ancho}`;
        if (!grupos.has(key)) {
          const firmaBob = `${norm(b.tipo_papel)}__${norm(b.fabricante)}__${Math.round(Number(b.gramaje) || 0)}`;
          const matchCat = mapaNombreACodigo.get(norm(nombre)) || mapaFirmaACodigo.get(firmaBob);
          grupos.set(key, {
            codigo: matchCat?.codigo || nombre.slice(0, 30),
            nombre,
            tipo_papel: String(b.tipo_papel || '').trim(),
            fabricante: String(b.fabricante || '').trim(),
            proveedor: String(b.proveedor || '').trim(),
            color: String(b.color || '').trim(),
            gramaje: Number(b.gramaje) || 0,
            precio_kg: Number(matchCat?.precio_kg || 0),
            ancho_mm: ancho,
            stock_kg: 0,
            cantidad_bobinas: 0
          });
        }
        const g = grupos.get(key);
        g.stock_kg += peso;
        g.cantidad_bobinas += 1;
      }

      await client.query('DELETE FROM corrugadora_stock_papeles WHERE stock_kg > 0');

      let count = 0;
      for (const g of grupos.values()) {
        await client.query(
          `INSERT INTO corrugadora_stock_papeles (
            codigo, nombre, precio_kg, fabricante, proveedor, color,
            gramaje, tipo_papel, stock_kg, valor_stock, ancho_mm, cantidad_bobinas, actualizado_en
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())`,
          [
            g.codigo, g.nombre, g.precio_kg, g.fabricante, g.proveedor, g.color,
            g.gramaje, g.tipo_papel, Math.round(g.stock_kg * 100) / 100,
            Math.round(g.stock_kg * g.precio_kg * 100) / 100,
            g.ancho_mm, g.cantidad_bobinas
          ]
        );
        count++;
      }
      return count;
    });

    res.json({ ok: true, mensaje: `MACRO_BOBINAS sincronizado: ${insertados} grupos (papel × ancho) con stock real.` });
  } catch (err) {
    res.status(500).json({ error: 'Error en sync-bobinas: ' + err.message });
  }
});

// 5. SINCRONIZAR TRAZADORES.csv (Deduplicado por codigo_producto)
router.post('/sync-trazadores', async (req, res) => {
  const { trazadores = [] } = req.body;
  if (!Array.isArray(trazadores) || trazadores.length === 0) {
    return res.status(400).json({ error: 'No llegaron trazadores.' });
  }

  try {
    const procesados = await ejecutarConDB(async (client) => {
      let count = 0;
      for (const t of trazadores) {
        const cod = String(t.codigo_producto || '').trim();
        const traz = String(t.trazados || '').trim();
        if (!cod || !traz) continue;

        await client.query(
          `INSERT INTO corrugadora_trazados_producto (codigo_producto, trazados, actualizado_en)
           VALUES ($1, $2, NOW())
           ON CONFLICT (codigo_producto) DO UPDATE SET
             trazados = EXCLUDED.trazados,
             actualizado_en = NOW()`,
          [cod, traz]
        );
        count++;
      }
      return count;
    });

    res.json({ ok: true, mensaje: `TRAZADORES sincronizados: ${procesados} productos.` });
  } catch (err) {
    res.status(500).json({ error: 'Error en sync-trazadores: ' + err.message });
  }
});

module.exports = router;