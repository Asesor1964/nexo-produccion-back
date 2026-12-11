const express = require('express');
const router = express.Router();
const db = require('../db');

const ANCHOS_BASE_DEFAULT = [1000, 1400, 1650, 1800, 1900, 2050, 2150];

// =========================================================================
// 1. INICIALIZACIÓN DE TABLAS DEL CEREBRO DE CORRUGADORA
// =========================================================================
const asegurarTablasCorrugadora = async () => {
  try {
    // 1. Formatos / Anchos de bobina disponibles
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_anchos_bobina (
        id SERIAL PRIMARY KEY,
        ancho_mm INTEGER UNIQUE NOT NULL,
        activo BOOLEAN DEFAULT TRUE,
        observacion VARCHAR(120)
      );
    `);

    for (const ancho of ANCHOS_BASE_DEFAULT) {
      await db.query(
        `INSERT INTO public.corrugadora_anchos_bobina (ancho_mm, activo, observacion)
         VALUES ($1, TRUE, 'Formato estándar de planta')
         ON CONFLICT (ancho_mm) DO NOTHING`,
        [ancho]
      );
    }

    // 2. Catálogo de Claves de Material (Simple y Doble Onda + RCT/CCT)
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_claves_material (
        id SERIAL PRIMARY KEY,
        clave VARCHAR(80) UNIQUE NOT NULL,
        onda VARCHAR(20) DEFAULT 'C',
        es_doble_onda BOOLEAN DEFAULT FALSE,
        liner_ext_ideal VARCHAR(80),
        liner_ext_gramaje NUMERIC DEFAULT 0,
        liner_ext_rct NUMERIC DEFAULT 0,
        medium_ideal VARCHAR(80),
        onda1_gramaje NUMERIC DEFAULT 0,
        onda1_cct NUMERIC DEFAULT 0,
        liner_int_ideal VARCHAR(80),
        liner_int_gramaje NUMERIC DEFAULT 0,
        liner_int_rct NUMERIC DEFAULT 0,
        onda2_ideal VARCHAR(80),
        onda2_gramaje NUMERIC DEFAULT 0,
        onda2_cct NUMERIC DEFAULT 0,
        entretapa_ideal VARCHAR(80),
        entretapa_gramaje NUMERIC DEFAULT 0,
        entretapa_rct NUMERIC DEFAULT 0,
        gramaje_total_teorico NUMERIC DEFAULT 0,
        alternativas_aprobadas JSONB DEFAULT '[]'::jsonb,
        activo BOOLEAN DEFAULT TRUE
      );
    `);

    await db.query(`
      ALTER TABLE public.corrugadora_claves_material
        ADD COLUMN IF NOT EXISTS es_doble_onda BOOLEAN DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS liner_ext_gramaje NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS liner_ext_rct NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS onda1_gramaje NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS onda1_cct NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS liner_int_gramaje NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS liner_int_rct NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS onda2_ideal VARCHAR(80),
        ADD COLUMN IF NOT EXISTS onda2_gramaje NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS onda2_cct NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS entretapa_ideal VARCHAR(80),
        ADD COLUMN IF NOT EXISTS entretapa_gramaje NUMERIC DEFAULT 0,
        ADD COLUMN IF NOT EXISTS entretapa_rct NUMERIC DEFAULT 0;
    `).catch(() => {});

    await db.query(`
      ALTER TABLE public.corrugadora_claves_material
        ADD COLUMN IF NOT EXISTS es_dual_arch BOOLEAN DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS onda_refuerzo_ideal VARCHAR(80);
    `).catch(() => {});

    // 3. Stock Real de Papeles / Bobinas (desde REGISTRO DE PAPELES.csv o Bobinas.csv)
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_stock_papeles (
        codigo VARCHAR(60) PRIMARY KEY,
        nombre VARCHAR(200),
        precio_kg NUMERIC DEFAULT 0,
        fabricante VARCHAR(100),
        proveedor VARCHAR(150),
        color VARCHAR(50),
        gramaje NUMERIC DEFAULT 0,
        tipo_papel VARCHAR(80),
        punto_pedido_kg NUMERIC DEFAULT 0,
        stock_kg NUMERIC DEFAULT 0,
        valor_stock NUMERIC DEFAULT 0,
        fsc VARCHAR(40),
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      ALTER TABLE public.corrugadora_stock_papeles
        ADD COLUMN IF NOT EXISTS ancho_mm INTEGER DEFAULT 0,
        ADD COLUMN IF NOT EXISTS cantidad_bobinas INTEGER DEFAULT 0;
    `).catch(() => {});

    // 4. Cola Real de Pendientes de Corrugadora (desde PENDIENTES DE CORRUGADORA.csv)
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_pendientes (
        numero_orden INTEGER PRIMARY KEY,
        fecha_pedido DATE,
        fecha_entrega DATE,
        clave_material VARCHAR(80),
        ancho_pref_mm INTEGER,
        codigo_producto VARCHAR(60),
        cliente VARCHAR(180),
        descripcion TEXT,
        largo_mm NUMERIC DEFAULT 0,
        ancho_mm NUMERIC DEFAULT 0,
        cant_pedido NUMERIC DEFAULT 0,
        cajas NUMERIC DEFAULT 0,
        planchas_necesarias NUMERIC DEFAULT 0,
        pendiente NUMERIC DEFAULT 0,
        m2_pendientes NUMERIC DEFAULT 0,
        primer_pedido BOOLEAN DEFAULT FALSE,
        progr_siguiente NUMERIC DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 5. Programa de Tiradas de Corrugadora
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_programas (
        id SERIAL PRIMARY KEY,
        codigo_tirada VARCHAR(50),
        clave_material VARCHAR(80) NOT NULL,
        papel_utilizado TEXT,
        es_alternativa_manual BOOLEAN DEFAULT FALSE,
        motivo_alternativa TEXT,
        ancho_bobina_mm INTEGER NOT NULL,
        ancho_utilizado_mm INTEGER NOT NULL,
        trim_mm INTEGER NOT NULL,
        trim_porcentaje NUMERIC(5,2) NOT NULL,
        metros_lineales NUMERIC(10,2) NOT NULL,
        consumo_estimado_kg NUMERIC(10,2) DEFAULT 0,
        pistas_detalle JSONB NOT NULL,
        estado VARCHAR(30) DEFAULT 'Programada',
        fecha_programacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      ALTER TABLE public.corrugadora_programas
        ADD COLUMN IF NOT EXISTS consumo_estimado_kg NUMERIC(10,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS prioridad_secuencia INTEGER DEFAULT 999,
        ADD COLUMN IF NOT EXISTS metros_reales NUMERIC(10,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS fecha_inicio TIMESTAMP,
        ADD COLUMN IF NOT EXISTS fecha_fin TIMESTAMP,
        ADD COLUMN IF NOT EXISTS portabobinas_asignados JSONB DEFAULT NULL;
    `).catch(() => {});

    // Migra la tabla que YA existe en Railway para sacar el límite viejo de 120 caracteres
    await db.query(`
      ALTER TABLE public.corrugadora_programas
        ALTER COLUMN papel_utilizado TYPE TEXT,
        ALTER COLUMN motivo_alternativa TYPE TEXT;
    `).catch((e) => console.warn('Aviso migrando corrugadora_programas:', e.message));

    // 6. Historial de Movimientos y Consumos de Papel
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_movimientos_papel (
        id SERIAL PRIMARY KEY,
        codigo_papel VARCHAR(60) NOT NULL,
        nombre_papel VARCHAR(200),
        ancho_mm INTEGER DEFAULT 0,
        tipo_movimiento VARCHAR(30) NOT NULL,
        cantidad_kg NUMERIC(10,2) NOT NULL,
        stock_anterior_kg NUMERIC(10,2) DEFAULT 0,
        stock_nuevo_kg NUMERIC(10,2) DEFAULT 0,
        codigo_tirada VARCHAR(50),
        observacion TEXT,
        fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      ALTER TABLE public.corrugadora_movimientos_papel
        ADD COLUMN IF NOT EXISTS ancho_mm INTEGER DEFAULT 0;
    `).catch(() => {});

    // 7. Fórmulas Originales y Alternativas de Papeles (desde RECETAS.csv)
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_recetas_formulas (
        id SERIAL PRIMARY KEY,
        clave VARCHAR(80) NOT NULL,
        formula_tipo VARCHAR(30) DEFAULT 'ORIGINAL',
        es_doble_onda BOOLEAN DEFAULT FALSE,
        es_dual_arch BOOLEAN DEFAULT FALSE,
        liner_ext VARCHAR(60) DEFAULT '',
        onda_1 VARCHAR(60) DEFAULT '',
        entretapa VARCHAR(60) DEFAULT '',
        onda_2 VARCHAR(60) DEFAULT '',
        onda_refuerzo VARCHAR(60) DEFAULT '',
        liner_int VARCHAR(60) DEFAULT '',
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      ALTER TABLE public.corrugadora_recetas_formulas
        ADD COLUMN IF NOT EXISTS es_dual_arch BOOLEAN DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS onda_refuerzo VARCHAR(60) DEFAULT '';
    `).catch(() => {});

    // 8. Catálogo de Trazados por Código de Producto (desde TRAZADORES.csv)
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_trazados_producto (
        codigo_producto VARCHAR(80) PRIMARY KEY,
        trazados VARCHAR(120) DEFAULT '',
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 9. Historial Real de Programación Manual (Procusto) para Entrenamiento IA
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_historial_procusto (
        id SERIAL PRIMARY KEY,
        progr_num INTEGER NOT NULL,
        grupo INTEGER DEFAULT 1,
        tramo INTEGER NOT NULL,
        metros NUMERIC(10,2) DEFAULT 0,
        clave_material VARCHAR(80) NOT NULL,
        bobina_mm INTEGER NOT NULL,
        pedido INTEGER NOT NULL,
        cliente VARCHAR(200),
        producto VARCHAR(250),
        trazados VARCHAR(120),
        salidas NUMERIC(6,2) NOT NULL,
        largo_mm NUMERIC(10,2) NOT NULL,
        ancho_mm NUMERIC(10,2) NOT NULL,
        programado NUMERIC(12,2) DEFAULT 0,
        fabricado NUMERIC(12,2) DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (progr_num, grupo, tramo, pedido)
      );
    `);

    // 10. Base de Conocimiento IA: Combinaciones / Firmas de Cuchillas Validadas
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_conocimiento_firmas (
        id SERIAL PRIMARY KEY,
        bobina_mm INTEGER NOT NULL,
        clave_material VARCHAR(80) NOT NULL,
        firma_medidas VARCHAR(200) NOT NULL,
        veces_usada INTEGER DEFAULT 1,
        metros_totales NUMERIC(14,2) DEFAULT 0,
        trim_promedio_pct NUMERIC(6,2) DEFAULT 0,
        salidas_totales INTEGER DEFAULT 1,
        usa_reproceso_x2 BOOLEAN DEFAULT FALSE,
        origen VARCHAR(30) DEFAULT 'PROCUSTO',
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (bobina_mm, clave_material, firma_medidas)
      );
    `);

    // 11. Base de Conocimiento IA: Perfil Estadístico Aprendido por Clave
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_conocimiento_claves (
        clave_material VARCHAR(80) PRIMARY KEY,
        tramos_analizados INTEGER DEFAULT 0,
        metros_totales NUMERIC(14,2) DEFAULT 0,
        bobina_dominante_mm INTEGER DEFAULT 2050,
        trim_global_pct NUMERIC(6,2) DEFAULT 3.5,
        trim_p90_pct NUMERIC(6,2) DEFAULT 6.5,
        permite_trim_cero BOOLEAN DEFAULT FALSE,
        tramos_reproceso_6_7 INTEGER DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (err) {
    console.error('Aviso inicializando tablas de Corrugadora:', err.message);
  }
};
asegurarTablasCorrugadora();

const normalizarClave = (txt) => {
  if (!txt) return 'SIN_CLAVE';
  return String(txt).replace(/"/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
};

// Firma determinística de cuchillas: ej "337x5+417x1" (idéntica en SQL y JS)
const armarFirmaMedidas = (listaPistas) => {
  return (Array.isArray(listaPistas) ? listaPistas : [])
    .map((p) => ({
      a: Math.round(Number(p.ancho_mm ?? p.orden?.ancho_mm) || 0),
      s: Math.round(Number(p.salidas) || 0)
    }))
    .filter((x) => x.a > 0 && x.s > 0)
    .sort((x, y) => x.a - y.a || x.s - y.s)
    .map((x) => `${x.a}x${x.s}`)
    .join('+');
};

// Valida salidas físicas de Slitter (máx 5) y distribuye 1 o 2 tiras dobles (Reproceso ×2) para 6 o 7 planchas/corte
const asignarReprocesoSlitter = (detallePistas) => {
  const salidasTotales = detallePistas.reduce((acc, d) => acc + Number(d.salidas || 0), 0);
  if (salidasTotales < 1 || salidasTotales > 7) return null;

  let tirasDoblesPendientes = Math.max(0, salidasTotales - 5); // 0 para <=5, 1 para 6, 2 para 7
  const resultado = detallePistas.map((d) => {
    const paresDisponibles = Math.floor(Number(d.salidas || 0) / 2);
    const tirasDobles = Math.min(tirasDoblesPendientes, paresDisponibles);
    tirasDoblesPendientes -= tirasDobles;
    return {
      ...d,
      reproceso_x2: tirasDobles > 0,
      tiras_dobles_reproceso: tirasDobles,
      salidas_slitter: Number(d.salidas) - tirasDobles,
      ancho_tira_reproceso_mm: tirasDobles > 0 ? Number(d.ancho_mm) * 2 : 0
    };
  });

  // Si no se pudo empaquetar dentro de 5 salidas físicas de Slitter, se descarta
  if (tirasDoblesPendientes > 0) return null;
  return resultado;
};

const parseFechaISO = (fechaStr) => {
  if (!fechaStr) return null;
  const limpia = String(fechaStr).trim();
  if (!limpia) return null;
  const partes = limpia.split(/[\/\-]/);
  if (partes.length === 3) {
    if (partes[0].length === 4) return limpia;
    const dia = partes[0].padStart(2, '0');
    const mes = partes[1].padStart(2, '0');
    const anio = partes[2].length === 2 ? `20${partes[2]}` : partes[2];
    const iso = `${anio}-${mes}-${dia}`;
    return isNaN(Date.parse(iso)) ? null : iso;
  }
  return null;
};

// Busca la receta exacta (ej. "TMZ390 RH") y si no existe, busca por código base ("TMZ390")
const buscarRecetaPorClave = (clavesMap, claveStr) => {
  const full = normalizarClave(claveStr);
  if (clavesMap.has(full)) return clavesMap.get(full);
  const base = full.split(/\s+/)[0];
  if (clavesMap.has(base)) return clavesMap.get(base);
  return null;
};

// Deduce la onda real según la 3ra letra de la clave (C, B, E, Z=CB, Y=CE, TSFAZ=SF)
const deducirOndaPorClave = (claveStr, esDobleFlag = false) => {
  const full = normalizarClave(claveStr);
  const base = full.split(/\s+/)[0];
  if (base === 'TSFAZ' || base.startsWith('TSF')) return 'SF';
  const letra3 = base.length >= 3 ? base[2] : '';
  if (letra3 === 'Z') return 'CB';
  if (letra3 === 'Y') return 'CE';
  if (letra3 === 'B') return 'B';
  if (letra3 === 'E') return 'E';
  if (letra3 === 'C') return 'C';
  return esDobleFlag ? 'CB' : 'C';
};

// Desdobla tokens Dual Arch de RECETAS.csv ("OD 220", "OC 110 D", "OC 110 D220", "OD 95/110")
const desdoblarOndaDualArch = (token) => {
  const t = String(token || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!t) return { ondaBase: '', ondaRefuerzo: '', esDualArch: false };

  // Ej: "OD 95/110" -> Onda 1: OC 95, Dual Arch: OC 110
  const mPar = t.match(/^OD\s*(\d{2,3})\s*\/\s*(\d{2,3})$/);
  if (mPar) {
    return { ondaBase: `OC ${mPar[1]}`, ondaRefuerzo: `OC ${mPar[2]}`, esDualArch: true };
  }

  // Ej: "OD 220" -> 2 bobinas de OC 110
  const mDoble = t.match(/^OD\s*(\d{2,3})$/);
  if (mDoble) {
    const mitad = Math.round(Number(mDoble[1]) / 2);
    return { ondaBase: `OC ${mitad}`, ondaRefuerzo: `OC ${mitad}`, esDualArch: true };
  }

  // Ej: "OC 110 D" o "OC 110 D220" -> 2 bobinas de OC 110
  const mSufijoD = t.match(/^([A-Z]+)\s*(\d{2,3})\s*D(?:\d+)?$/);
  if (mSufijoD) {
    const baseTok = `${mSufijoD[1]} ${mSufijoD[2]}`;
    return { ondaBase: baseTok, ondaRefuerzo: baseTok, esDualArch: true };
  }

  // Normaliza espacio entre letras y números ("B150" -> "B 150", "OE180" -> "OE 180")
  const norm = t.replace(/^([A-Z]+)(\d)/, '$1 $2');
  return { ondaBase: norm, ondaRefuerzo: '', esDualArch: false };
};

const obtenerFactorOnda = (ondaStr, puesto = 'onda_1') => {
  const o = String(ondaStr || 'C').trim().toUpperCase();
  if (o === 'E') return 1.27;
  if (o === 'B') return 1.36;
  if (o === 'CE') {
    return (puesto === 'onda_2' || puesto === 'onda_refuerzo') ? 1.27 : 1.42;
  }
  if (o === 'CB' || o === 'BC') {
    return (puesto === 'onda_2' || puesto === 'onda_refuerzo') ? 1.36 : 1.42;
  }
  return 1.42; // Onda C y Simple Faz (SF)
};

const calcularEctObjetivoClave = (claveObj) => {
  if (!claveObj) return 0;
  return (
    (Number(claveObj.liner_ext_rct) || 0) +
    (Number(claveObj.onda1_cct) || 0) +
    (Number(claveObj.liner_int_rct) || 0) +
    (Number(claveObj.onda2_cct) || 0) +
    (Number(claveObj.entretapa_rct) || 0)
  );
};

const calcularGramajeEfectivoClave = (claveObj) => {
  if (!claveObj) return 420;
  const onda = claveObj.onda || deducirOndaPorClave(claveObj.clave, claveObj.es_doble_onda);
  const le = Number(claveObj.liner_ext_gramaje) || 0;
  const o1 = (Number(claveObj.onda1_gramaje) || 0) * obtenerFactorOnda(onda, 'onda_1');
  const li = Number(claveObj.liner_int_gramaje) || 0;
  const o2 = (Number(claveObj.onda2_gramaje) || 0) * obtenerFactorOnda(onda, 'onda_2');
  const ent = Number(claveObj.entretapa_gramaje) || 0;
  const suma = le + o1 + li + o2 + ent;
  return suma > 0 ? suma : (Number(claveObj.gramaje_total_teorico) || 420);
};

// =========================================================================
// 2. ENDPOINTS DE IMPORTACIÓN DE CSV (CLAVES, PAPELES/BOBINAS, PENDIENTES)
// =========================================================================

// A) Importar CLAVES.csv
router.post('/importar-claves', async (req, res) => {
  const { claves = [] } = req.body;
  if (!Array.isArray(claves) || claves.length === 0) {
    return res.status(400).json({ error: 'No se recibieron claves válidas.' });
  }
  try {
    let procesadas = 0;
    for (const c of claves) {
      const clave = normalizarClave(c.clave);
      if (!clave || clave === 'SIN_CLAVE') continue;

      const ondaDetectada = deducirOndaPorClave(
        clave,
        Boolean(c.onda2_ideal || (Number(c.onda2_gramaje) || 0) > 0)
      );
      const esDoble = ondaDetectada === 'CB' || ondaDetectada === 'CE';

      const gramajeTotal =
        (Number(c.liner_ext_gramaje) || 0) +
        (Number(c.onda1_gramaje) || 0) +
        (Number(c.liner_int_gramaje) || 0) +
        (Number(c.onda2_gramaje) || 0) +
        (Number(c.entretapa_gramaje) || 0);

      await db.query(
        `INSERT INTO public.corrugadora_claves_material (
           clave, onda, es_doble_onda,
           liner_ext_ideal, liner_ext_gramaje, liner_ext_rct,
           medium_ideal, onda1_gramaje, onda1_cct,
           liner_int_ideal, liner_int_gramaje, liner_int_rct,
           onda2_ideal, onda2_gramaje, onda2_cct,
           entretapa_ideal, entretapa_gramaje, entretapa_rct,
           gramaje_total_teorico
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19
         )
         ON CONFLICT (clave) DO UPDATE SET
           onda = EXCLUDED.onda,
           es_doble_onda = EXCLUDED.es_doble_onda,
           liner_ext_ideal = EXCLUDED.liner_ext_ideal,
           liner_ext_gramaje = EXCLUDED.liner_ext_gramaje,
           liner_ext_rct = EXCLUDED.liner_ext_rct,
           medium_ideal = EXCLUDED.medium_ideal,
           onda1_gramaje = EXCLUDED.onda1_gramaje,
           onda1_cct = EXCLUDED.onda1_cct,
           liner_int_ideal = EXCLUDED.liner_int_ideal,
           liner_int_gramaje = EXCLUDED.liner_int_gramaje,
           liner_int_rct = EXCLUDED.liner_int_rct,
           onda2_ideal = EXCLUDED.onda2_ideal,
           onda2_gramaje = EXCLUDED.onda2_gramaje,
           onda2_cct = EXCLUDED.onda2_cct,
           entretapa_ideal = EXCLUDED.entretapa_ideal,
           entretapa_gramaje = EXCLUDED.entretapa_gramaje,
           entretapa_rct = EXCLUDED.entretapa_rct,
           gramaje_total_teorico = EXCLUDED.gramaje_total_teorico`,
        [
          clave,
          ondaDetectada,
          esDoble,
          c.liner_ext_ideal || '', Number(c.liner_ext_gramaje) || 0, Number(c.liner_ext_rct) || 0,
          c.medium_ideal || '', Number(c.onda1_gramaje) || 0, Number(c.onda1_cct) || 0,
          c.liner_int_ideal || '', Number(c.liner_int_gramaje) || 0, Number(c.liner_int_rct) || 0,
          c.onda2_ideal || '', Number(c.onda2_gramaje) || 0, Number(c.onda2_cct) || 0,
          c.entretapa_ideal || '', Number(c.entretapa_gramaje) || 0, Number(c.entretapa_rct) || 0,
          gramajeTotal
        ]
      );
      procesadas++;
    }
    res.json({ status: 'ok', procesadas, mensaje: `Se sincronizaron ${procesadas} claves técnicas (Simple, Simple Faz, Doble Onda CB/CE) con sus RCT/CCT.` });
  } catch (error) {
    res.status(500).json({ error: 'Error importando CLAVES.csv: ' + error.message });
  }
});

// Importar REGISTRO DE PAPELES.csv exclusivamente al Catálogo Oficial (sin tocar stock por formato)
router.post('/importar-papeles', async (req, res) => {
  const { papeles = [] } = req.body;
  if (!Array.isArray(papeles) || papeles.length === 0) {
    return res.status(400).json({ error: 'No se recibieron papeles para el catálogo.' });
  }

  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_catalogo_papeles (
        codigo VARCHAR(60) PRIMARY KEY,
        nombre TEXT,
        gramaje NUMERIC DEFAULT 0,
        tipo_papel VARCHAR(80),
        fabricante VARCHAR(120),
        proveedor VARCHAR(120),
        precio_kg NUMERIC DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT NOW()
      )
    `);

    // Deduplicar por código (REGISTRO DE PAPELES.csv suele traer códigos repetidos)
    const mapa = new Map();
    for (const p of papeles) {
      const cod = String(p.codigo || '').trim().toUpperCase();
      if (!cod || cod === '\\--') continue;
      if (!mapa.has(cod)) mapa.set(cod, { ...p, codigo: cod });
    }

    let cargados = 0;
    for (const p of mapa.values()) {
      await db.query(
        `INSERT INTO public.corrugadora_catalogo_papeles
           (codigo, nombre, gramaje, tipo_papel, fabricante, proveedor, precio_kg, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (codigo) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           gramaje = EXCLUDED.gramaje,
           tipo_papel = EXCLUDED.tipo_papel,
           fabricante = EXCLUDED.fabricante,
           proveedor = EXCLUDED.proveedor,
           precio_kg = EXCLUDED.precio_kg,
           actualizado_en = NOW()`,
        [
          p.codigo,
          p.nombre || p.codigo,
          Number(p.gramaje) || 0,
          p.tipo_papel || '',
          p.fabricante || '',
          p.proveedor || '',
          Number(p.precio_kg) || 0
        ]
      );
      cargados++;
    }

    res.json({
      status: 'ok',
      mensaje: `Catálogo Oficial actualizado: ${cargados} códigos únicos cargados (sin modificar el stock físico por bobina).`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando catálogo de papeles: ' + error.message });
  }
});

// Importar Listado de Stock Disponible de Procusto (Reporte_Nomenclatura.csv)
// Actualiza Catálogo Oficial + Stock por (codigo, ancho_mm) usando la columna Disponible
router.post('/importar-stock-procusto', async (req, res) => {
  const { filas = [] } = req.body;
  if (!Array.isArray(filas) || filas.length === 0) {
    return res.status(400).json({ error: 'No se recibieron filas válidas del reporte de Procusto.' });
  }

  const inferirTipoPapel = (codigo, desc) => {
    const txt = `${codigo || ''} ${desc || ''}`.toUpperCase();
    if (txt.includes('ENCOLAD') || /^OE\d/.test(codigo)) return 'ONDA ENCOLADO';
    if (txt.includes('SEMIQUIM') || /^S\d/.test(codigo)) return 'SEMIQUIMICO';
    if (txt.includes('ONDA') || /^(O|ON)\d/.test(codigo)) return 'ONDA';
    if (txt.includes('BLANCO') || /^B/.test(codigo)) return 'BLANCO';
    if (txt.includes('TEST') || /^T\d/.test(codigo)) return 'TEST LINER';
    if (txt.includes('KRAFT') || /^K/.test(codigo)) return 'KRAFT';
    if (txt.includes('CARTULINA') || /^C\d/.test(codigo)) return 'CARTULINA';
    return 'GENERAL';
  };

  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_catalogo_papeles (
        codigo VARCHAR(60) PRIMARY KEY,
        nombre TEXT,
        gramaje NUMERIC DEFAULT 0,
        tipo_papel VARCHAR(80),
        fabricante VARCHAR(120),
        proveedor VARCHAR(120),
        precio_kg NUMERIC DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT NOW()
      )
    `);

    const mapaStock = new Map();
    const mapaCatalogo = new Map();

    for (const f of filas) {
      const cod = String(f.codigo || '').trim().toUpperCase();
      const ancho = Math.round(Number(f.ancho_mm) || 0);
      const gramaje = Number(f.gramaje) || 0;
      const disponible = Number(f.disponible_kg) || 0;
      const desc = String(f.descripcion || cod).trim();
      if (!cod || ancho <= 0) continue;

      const tipo = inferirTipoPapel(cod, desc);
      mapaCatalogo.set(cod, { codigo: cod, nombre: desc, gramaje, tipo_papel: tipo });
      mapaStock.set(`${cod}__${ancho}`, { codigo: cod, nombre: desc, ancho_mm: ancho, gramaje, tipo_papel: tipo, stock_kg: disponible });
    }

    for (const c of mapaCatalogo.values()) {
      await db.query(
        `INSERT INTO public.corrugadora_catalogo_papeles
           (codigo, nombre, gramaje, tipo_papel, actualizado_en)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (codigo) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           gramaje = EXCLUDED.gramaje,
           tipo_papel = EXCLUDED.tipo_papel,
           actualizado_en = NOW()`,
        [c.codigo, c.nombre, c.gramaje, c.tipo_papel]
      );
    }

    for (const s of mapaStock.values()) {
      await db.query(
        `INSERT INTO public.corrugadora_stock_papeles
           (codigo, nombre, tipo_papel, gramaje, stock_kg, ancho_mm, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (codigo, ancho_mm) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           tipo_papel = EXCLUDED.tipo_papel,
           gramaje = EXCLUDED.gramaje,
           stock_kg = EXCLUDED.stock_kg,
           actualizado_en = NOW()`,
        [s.codigo, s.nombre, s.tipo_papel, s.gramaje, s.stock_kg, s.ancho_mm]
      );
    }

    res.json({
      status: 'ok',
      mensaje: `Procusto importado: ${mapaStock.size} bobinas (código + ancho) actualizadas con stock Disponible y ${mapaCatalogo.size} códigos en Catálogo Oficial.`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando reporte de Procusto: ' + error.message });
  }
});

// =========================================================================
// 📥 IMPORTAR MACRO_BOBINAS.csv (Solo PAPEL CARTON, Activas, Ancho >= 1000 mm)
// =========================================================================
router.post('/importar-macro-bobinas', async (req, res) => {
  const { grupos } = req.body;
  if (!Array.isArray(grupos) || grupos.length === 0) {
    return res.status(400).json({ error: 'No se recibieron bobinas válidas de PAPEL CARTON (>= 1000 mm).' });
  }

  try {
    // 1. Leer catálogo actual para conservar códigos cortos (ej: "B02 ERI") por nombre de papel
    const catRes = await db.query(
      `SELECT DISTINCT ON (UPPER(TRIM(nombre))) codigo, UPPER(TRIM(nombre)) AS nom_key
       FROM public.corrugadora_stock_papeles
       WHERE codigo IS NOT NULL AND nombre IS NOT NULL`
    );
    const mapaCodigos = new Map();
    catRes.rows.forEach(r => mapaCodigos.set(r.nom_key, r.codigo));

    // 2. Reemplazar el stock actual por el inventario real con formato
    await db.query('DELETE FROM public.corrugadora_stock_papeles');

    let insertados = 0;
    for (const g of grupos) {
      const nomKey = String(g.nombre || '').trim().toUpperCase();
      let codigoFinal = mapaCodigos.get(nomKey);

      if (!codigoFinal) {
        const prefTipo = String(g.tipo_papel || 'PAP').replace(/[^A-Z]/gi, '').slice(0, 2).toUpperCase();
        const prefFab = String(g.fabricante || 'GEN').replace(/[^A-Z]/gi, '').slice(0, 3).toUpperCase();
        codigoFinal = `${prefTipo}${g.gramaje || 0} ${prefFab}`.trim();
      }

      await db.query(
        `INSERT INTO public.corrugadora_stock_papeles
          (codigo, nombre, tipo_papel, gramaje, fabricante, proveedor, color, stock_kg, punto_pedido_kg, ancho_mm, cantidad_bobinas, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, NOW())
         ON CONFLICT (codigo, ancho_mm) DO UPDATE SET
           stock_kg = public.corrugadora_stock_papeles.stock_kg + EXCLUDED.stock_kg,
           cantidad_bobinas = public.corrugadora_stock_papeles.cantidad_bobinas + EXCLUDED.cantidad_bobinas,
           actualizado_en = NOW()`,
        [
          codigoFinal,
          g.nombre,
          g.tipo_papel || '',
          Number(g.gramaje) || 0,
          g.fabricante || '',
          g.proveedor || '',
          g.color || '',
          Math.round(Number(g.stock_kg) || 0),
          Number(g.ancho_mm) || 0,
          Number(g.cantidad_bobinas) || 0
        ]
      );
      insertados++;
    }

    const totalKg = Math.round(grupos.reduce((acc, g) => acc + (Number(g.stock_kg) || 0), 0));
    const totalBob = grupos.reduce((acc, g) => acc + (Number(g.cantidad_bobinas) || 0), 0);

    res.json({
      status: 'ok',
      mensaje: `Stock actualizado desde MACRO_BOBINAS: ${totalBob} bobinas (${totalKg.toLocaleString('es-AR')} kg) en ${insertados} combinaciones Papel + Formato (>= 1000 mm).`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando MACRO_BOBINAS: ' + error.message });
  }
});

// C) Importar PENDIENTES DE CORRUGADORA.csv
router.post('/importar-pendientes', async (req, res) => {
  const { pendientes = [], reemplazar_cola = true } = req.body;
  if (!Array.isArray(pendientes) || pendientes.length === 0) {
    return res.status(400).json({ error: 'No se recibieron órdenes pendientes válidas.' });
  }
  try {
    if (reemplazar_cola) {
      await db.query('TRUNCATE TABLE public.corrugadora_pendientes');
    }

    let procesados = 0;
    for (const item of pendientes) {
      const numOrden = parseInt(item.numero_orden, 10);
      if (!numOrden || isNaN(numOrden)) continue;

      await db.query(
        `INSERT INTO public.corrugadora_pendientes (
           numero_orden, fecha_pedido, fecha_entrega, clave_material, ancho_pref_mm,
           codigo_producto, cliente, descripcion, largo_mm, ancho_mm,
           cant_pedido, cajas, planchas_necesarias, pendiente, m2_pendientes,
           primer_pedido, progr_siguiente, actualizado_en
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, NOW())
         ON CONFLICT (numero_orden) DO UPDATE SET
           fecha_pedido = EXCLUDED.fecha_pedido,
           fecha_entrega = EXCLUDED.fecha_entrega,
           clave_material = EXCLUDED.clave_material,
           ancho_pref_mm = EXCLUDED.ancho_pref_mm,
           codigo_producto = EXCLUDED.codigo_producto,
           cliente = EXCLUDED.cliente,
           descripcion = EXCLUDED.descripcion,
           largo_mm = EXCLUDED.largo_mm,
           ancho_mm = EXCLUDED.ancho_mm,
           cant_pedido = EXCLUDED.cant_pedido,
           cajas = EXCLUDED.cajas,
           planchas_necesarias = EXCLUDED.planchas_necesarias,
           pendiente = EXCLUDED.pendiente,
           m2_pendientes = EXCLUDED.m2_pendientes,
           primer_pedido = EXCLUDED.primer_pedido,
           progr_siguiente = EXCLUDED.progr_siguiente,
           actualizado_en = NOW()`,
        [
          numOrden,
          parseFechaISO(item.fecha_pedido),
          parseFechaISO(item.fecha_entrega),
          normalizarClave(item.clave_material),
          item.ancho_pref_mm ? parseInt(item.ancho_pref_mm, 10) : null,
          String(item.codigo_producto || '').trim(),
          String(item.cliente || 'Sin cliente').trim(),
          String(item.descripcion || 'Sin descripción').trim(),
          Number(item.largo_mm) || 0,
          Number(item.ancho_mm) || 0,
          Number(item.cant_pedido) || 0,
          Number(item.cajas) || 0,
          Number(item.planchas_necesarias) || 0,
          Number(item.pendiente) || 0,
          Number(item.m2_pendientes) || 0,
          Boolean(item.primer_pedido),
          Number(item.progr_siguiente) || 0
        ]
      );
      procesados++;
    }

    res.json({
      status: 'ok',
      procesados,
      mensaje: `Cola de Corrugadora actualizada: ${procesados} órdenes pendientes reales cargadas.`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando PENDIENTES DE CORRUGADORA.csv: ' + error.message });
  }
});

// D) Importar RECETAS.csv (Fórmulas Originales y Alternativas + Desdoble Automático Dual Arch)
router.post('/importar-recetas', async (req, res) => {
  const { recetas = [] } = req.body;
  if (!Array.isArray(recetas) || recetas.length === 0) {
    return res.status(400).json({ error: 'No se recibieron recetas válidas.' });
  }

  const normalizarLiner = (txt) =>
    String(txt || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, ' ')
      .replace(/^([A-Z]+)(\d)/, '$1 $2');

  try {
    await db.query(`
      ALTER TABLE public.corrugadora_recetas_formulas
        ADD COLUMN IF NOT EXISTS es_dual_arch BOOLEAN DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS onda_refuerzo VARCHAR(60) DEFAULT '';
    `).catch(() => {});

    await db.query('TRUNCATE TABLE public.corrugadora_recetas_formulas RESTART IDENTITY');

    let procesadas = 0;
    let dualArchDetectadas = 0;
    const clavesEnRecetas = new Set();

    for (const r of recetas) {
      const clave = normalizarClave(r.clave);
      const tipo = String(r.formula_tipo || '').trim().toUpperCase();
      if (!clave || clave === 'SIN_CLAVE' || clave === 'CLAVES') continue;
      if (tipo !== 'ORIGINAL' && tipo !== 'ALTERNATIVO') continue;

      clavesEnRecetas.add(clave);

      const p1 = normalizarLiner(r.p1);
      const d2 = desdoblarOndaDualArch(r.p2);
      const p3Raw = String(r.p3 || '').trim();
      const p4Raw = String(r.p4 || '').trim();
      const p5Raw = String(r.p5 || '').trim();

      const esDoble = Boolean(p4Raw || p5Raw);
      let entretapa = '';
      let onda2 = '';
      let linerInt = '';
      let ondaRefuerzo = d2.ondaRefuerzo;
      let esDualArch = d2.esDualArch;

      if (esDoble) {
        entretapa = normalizarLiner(p3Raw);
        const d4 = desdoblarOndaDualArch(p4Raw);
        onda2 = d4.ondaBase;
        if (d4.esDualArch) {
          esDualArch = true;
          ondaRefuerzo = d4.ondaRefuerzo;
        }
        linerInt = normalizarLiner(p5Raw);
      } else {
        linerInt = normalizarLiner(p3Raw);
      }

      if (esDualArch) dualArchDetectadas++;

      await db.query(
        `INSERT INTO public.corrugadora_recetas_formulas (
           clave, formula_tipo, es_doble_onda, es_dual_arch,
           liner_ext, onda_1, entretapa, onda_2, onda_refuerzo, liner_int
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          clave,
          tipo,
          esDoble,
          esDualArch,
          p1,
          d2.ondaBase,
          entretapa,
          onda2,
          ondaRefuerzo,
          linerInt
        ]
      );
      procesadas++;
    }

    // Asegurar que claves de RECETAS.csv (ej: TMC6LI RH, TMY3LI RH) existan en la tabla maestra heredando RCT/CCT de su base
    for (const clv of clavesEnRecetas) {
      const base = clv.split(/\s+/)[0];
      const ondaClv = deducirOndaPorClave(clv);
      const esDobleClv = ondaClv === 'CB' || ondaClv === 'CE';

      const baseRes = await db.query(
        'SELECT * FROM public.corrugadora_claves_material WHERE clave = $1 LIMIT 1',
        [base]
      );
      const b = baseRes.rows[0] || {};

      await db.query(
        `INSERT INTO public.corrugadora_claves_material (
           clave, onda, es_doble_onda,
           liner_ext_ideal, liner_ext_gramaje, liner_ext_rct,
           medium_ideal, onda1_gramaje, onda1_cct,
           liner_int_ideal, liner_int_gramaje, liner_int_rct,
           onda2_ideal, onda2_gramaje, onda2_cct,
           entretapa_ideal, entretapa_gramaje, entretapa_rct,
           gramaje_total_teorico
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (clave) DO NOTHING`,
        [
          clv,
          ondaClv,
          esDobleClv,
          b.liner_ext_ideal || '', Number(b.liner_ext_gramaje) || 0, Number(b.liner_ext_rct) || 0,
          b.medium_ideal || '', Number(b.onda1_gramaje) || 0, Number(b.onda1_cct) || 0,
          b.liner_int_ideal || '', Number(b.liner_int_gramaje) || 0, Number(b.liner_int_rct) || 0,
          b.onda2_ideal || '', Number(b.onda2_gramaje) || 0, Number(b.onda2_cct) || 0,
          b.entretapa_ideal || '', Number(b.entretapa_gramaje) || 0, Number(b.entretapa_rct) || 0,
          Number(b.gramaje_total_teorico) || 0
        ]
      );
    }

    res.json({
      status: 'ok',
      procesadas,
      mensaje: `Se cargaron ${procesadas} fórmulas desde RECETAS.csv (${dualArchDetectadas} con Dual Arch desdobladas automáticamente).`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando RECETAS.csv: ' + error.message });
  }
});

// E) Importar TRAZADORES.csv (Trazados históricos por Código de Producto)
router.post('/importar-trazadores', async (req, res) => {
  const { trazadores = [] } = req.body;
  if (!Array.isArray(trazadores) || trazadores.length === 0) {
    return res.status(400).json({ error: 'No se recibieron trazadores válidos.' });
  }
  try {
    let procesados = 0;
    for (const t of trazadores) {
      const cod = String(t.codigo_producto || '').trim().toUpperCase();
      if (!cod) continue;
      const traz = String(t.trazados ?? '').replace(/"/g, '').trim();

      await db.query(
        `INSERT INTO public.corrugadora_trazados_producto (codigo_producto, trazados, actualizado_en)
         VALUES ($1, $2, NOW())
         ON CONFLICT (codigo_producto) DO UPDATE SET
           trazados = EXCLUDED.trazados,
           actualizado_en = NOW()`,
        [cod, traz]
      );
      procesados++;
    }
    res.json({
      status: 'ok',
      procesados,
      mensaje: `Se sincronizaron los trazados de ${procesados} productos desde TRAZADORES.csv.`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error importando TRAZADORES.csv: ' + error.message });
  }
});

// Helper: carga mapa de trazados y cruce numero_orden -> codigo_producto
const cargarMapaTrazados = async () => {
  const [resTraz, resMapOrd] = await Promise.all([
    db.query('SELECT codigo_producto, trazados FROM public.corrugadora_trazados_producto'),
    db.query('SELECT numero_orden, codigo_producto FROM public.corrugadora_pendientes')
  ]);
  const trazMap = new Map();
  resTraz.rows.forEach(r => {
    const k = String(r.codigo_producto || '').trim().toUpperCase();
    if (k) trazMap.set(k, String(r.trazados ?? '').trim());
  });
  const ordCodMap = new Map();
  resMapOrd.rows.forEach(r => {
    if (r.numero_orden && r.codigo_producto) {
      ordCodMap.set(Number(r.numero_orden), String(r.codigo_producto).trim().toUpperCase());
    }
  });
  return { trazMap, ordCodMap };
};

const resolverTrazado = (trazMap, ordCodMap, codigoProd, numOrden) => {
  const cod = String(codigoProd || '').trim().toUpperCase() || ordCodMap.get(Number(numOrden)) || '';
  return cod ? (trazMap.get(cod) ?? '') : '';
};

// =========================================================================
// 3. OBTENER CONTEXTO COMPLETO PARA EL PROGRAMADOR DE CORRUGADORA
// =========================================================================
router.get('/contexto', async (req, res) => {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.corrugadora_catalogo_papeles (
        codigo VARCHAR(60) PRIMARY KEY,
        nombre TEXT,
        gramaje NUMERIC DEFAULT 0,
        tipo_papel VARCHAR(80),
        fabricante VARCHAR(120),
        proveedor VARCHAR(120),
        precio_kg NUMERIC DEFAULT 0,
        actualizado_en TIMESTAMP DEFAULT NOW()
      )
    `);
    const [resAnchos, resClaves, resPapeles, resPendCorr, resProgramas, resRecetas, resCatalogo] = await Promise.all([
      db.query('SELECT * FROM public.corrugadora_anchos_bobina ORDER BY ancho_mm ASC'),
      db.query('SELECT * FROM public.corrugadora_claves_material ORDER BY clave ASC'),
      db.query('SELECT * FROM public.corrugadora_stock_papeles ORDER BY (CASE WHEN stock_kg > 0 THEN 0 ELSE 1 END), tipo_papel ASC, gramaje ASC'),
      db.query('SELECT * FROM public.corrugadora_pendientes WHERE pendiente > 0 ORDER BY fecha_entrega ASC NULLS LAST, numero_orden ASC'),
      db.query('SELECT * FROM public.corrugadora_programas ORDER BY id DESC LIMIT 40'),
      db.query(`
        SELECT * FROM public.corrugadora_recetas_formulas
        ORDER BY clave ASC, CASE WHEN formula_tipo = 'ORIGINAL' THEN 0 ELSE 1 END, id ASC
      `),
      db.query('SELECT * FROM public.corrugadora_catalogo_papeles ORDER BY codigo ASC')
    ]);

    const { trazMap, ordCodMap } = await cargarMapaTrazados();

    let pedidosNormalizados = [];
    let origenPedidos = 'CORRUGADORA_CSV';

    if (resPendCorr.rows.length > 0) {
      pedidosNormalizados = resPendCorr.rows.map(r => ({
        id: r.numero_orden,
        numero_orden: r.numero_orden,
        codigo_producto: r.codigo_producto,
        trazados: resolverTrazado(trazMap, ordCodMap, r.codigo_producto, r.numero_orden),
        cliente: r.cliente,
        producto_descripcion: r.descripcion,
        clave_material: normalizarClave(r.clave_material),
        largo_mm: Number(r.largo_mm) || 0,
        ancho_mm: Number(r.ancho_mm) || 0,
        ancho_pref_mm: r.ancho_pref_mm ? Number(r.ancho_pref_mm) : null,
        cantidad_pendiente: Number(r.pendiente) || 0,
        planchas_necesarias: Number(r.pendiente) || 0,
        planchas_originales: Number(r.planchas_necesarias) || Number(r.pendiente) || 0,
        m2_pendientes: Number(r.m2_pendientes) || 0,
        fecha_entrega: r.fecha_entrega,
        bocas: 1
      }));
    } else {
      origenPedidos = 'ORDENES_PRODUCCION';
      const resOrd = await db.query(`
        SELECT
          o.numero_orden AS id, o.numero_orden, o.codigo_producto,
          COALESCE(NULLIF(o.cliente, ''), p.cliente, 'Sin cliente') AS cliente,
          COALESCE(NULLIF(o.descripcion_producto, ''), p.descripcion, 'Sin descripción') AS producto_descripcion,
          GREATEST(0, COALESCE(o.cantidad_programada, 0) - COALESCE(o.cantidad_fabricada, 0)) AS cantidad_pendiente,
          COALESCE(o.largo, p.largo_mm, 0) AS largo_mm,
          COALESCE(o.ancho, p.ancho_mm, 0) AS ancho_mm,
          COALESCE(p.bocas, 1) AS bocas,
          COALESCE(NULLIF(p.material, ''), NULLIF(o.plancha, ''), 'SIN_CLAVE') AS clave_raw,
          o.fecha_entrega
        FROM ordenes_produccion o
        LEFT JOIN maestro_productos p ON TRIM(o.codigo_producto) = TRIM(p.codigo_producto)
        WHERE TRIM(LOWER(COALESCE(o.estado, 'pendiente'))) IN ('pendiente', 'habilitada', 'finalizada parcial')
          AND GREATEST(0, COALESCE(o.cantidad_programada, 0) - COALESCE(o.cantidad_fabricada, 0)) > 0
        ORDER BY o.fecha_entrega ASC NULLS LAST, o.numero_orden ASC
      `);
      pedidosNormalizados = resOrd.rows.map(r => {
        const cant = Number(r.cantidad_pendiente) || 0;
        const bocas = Math.max(1, Number(r.bocas) || 1);
        return {
          ...r,
          trazados: resolverTrazado(trazMap, ordCodMap, r.codigo_producto, r.numero_orden),
          clave_material: normalizarClave(r.clave_raw),
          largo_mm: Number(r.largo_mm) || 0,
          ancho_mm: Number(r.ancho_mm) || 0,
          cantidad_pendiente: cant,
          bocas,
          planchas_necesarias: Math.ceil(cant / bocas)
        };
      });
    }

    // Unimos claves de la tabla maestra + claves detectadas en pendientes (heredando receta base si existe)
    const clavesMap = new Map();
    resClaves.rows.forEach(c => clavesMap.set(normalizarClave(c.clave), c));
    pedidosNormalizados.forEach(p => {
      if (p.clave_material && p.clave_material !== 'SIN_CLAVE' && !clavesMap.has(p.clave_material)) {
        const base = buscarRecetaPorClave(clavesMap, p.clave_material);
        const ondaAuto = deducirOndaPorClave(p.clave_material, base?.es_doble_onda);
        clavesMap.set(
          p.clave_material,
          base
            ? { ...base, clave: p.clave_material }
            : {
                clave: p.clave_material,
                onda: ondaAuto,
                es_doble_onda: ondaAuto === 'CB' || ondaAuto === 'CE',
                es_dual_arch: false,
                liner_ext_ideal: '',
                medium_ideal: '',
                entretapa_ideal: '',
                onda2_ideal: '',
                onda_refuerzo_ideal: '',
                liner_int_ideal: '',
                alternativas_aprobadas: []
              }
        );
      }
    });

    const programasEnriquecidos = resProgramas.rows.map(prog => ({
      ...prog,
      pistas_detalle: (Array.isArray(prog.pistas_detalle) ? prog.pistas_detalle : []).map(p => ({
        ...p,
        trazados: p.trazados !== undefined && p.trazados !== ''
          ? p.trazados
          : resolverTrazado(trazMap, ordCodMap, p.codigo_producto, p.numero_orden)
      }))
    }));

    res.json({
      origen_pedidos: origenPedidos,
      anchos: resAnchos.rows,
      claves: Array.from(clavesMap.values()).sort((a, b) => a.clave.localeCompare(b.clave)),
      papeles_stock: resPapeles.rows,
      catalogo_papeles: resCatalogo.rows,
      pedidos: pedidosNormalizados,
      programas: programasEnriquecidos,
      recetas_formulas: resRecetas.rows
    });
  } catch (error) {
    console.error('❌ Error cargando contexto de Corrugadora:', error.message);
    res.status(500).json({ error: 'Error al cargar contexto de corrugadora: ' + error.message });
  }
});

// =========================================================================
// 4. GESTIÓN DE ANCHOS DE BOBINA Y MATRIZ DE EQUIVALENCIAS DE PAPEL
// =========================================================================
router.post('/anchos', async (req, res) => {
  const { ancho_mm, observacion } = req.body;
  const anchoNum = parseInt(ancho_mm, 10);
  if (!anchoNum || anchoNum < 500 || anchoNum > 3500) {
    return res.status(400).json({ error: 'Ingresá un ancho de bobina válido en milímetros.' });
  }
  try {
    const result = await db.query(
      `INSERT INTO public.corrugadora_anchos_bobina (ancho_mm, activo, observacion)
       VALUES ($1, TRUE, $2)
       ON CONFLICT (ancho_mm) DO UPDATE SET activo = TRUE
       RETURNING *`,
      [anchoNum, observacion || 'Agregado por Programación']
    );
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/anchos/:id/toggle', async (req, res) => {
  try {
    const result = await db.query(
      'UPDATE public.corrugadora_anchos_bobina SET activo = NOT activo WHERE id = $1 RETURNING *',
      [req.params.id]
    );
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/claves/:clave', async (req, res) => {
  const claveClean = normalizarClave(req.params.clave);
  const {
    onda,
    es_doble_onda = false,
    es_dual_arch = false,
    liner_ext_ideal,
    medium_ideal,
    entretapa_ideal = '',
    onda2_ideal = '',
    onda_refuerzo_ideal = '',
    liner_int_ideal,
    gramaje_total_teorico,
    alternativas_aprobadas
  } = req.body;

  const ondaNorm = String(onda || (es_doble_onda ? 'CB' : 'C')).toUpperCase();
  const dobleFinal = Boolean(es_doble_onda || ondaNorm === 'CB' || ondaNorm === 'CE');
  const dualFinal = Boolean(es_dual_arch);

  try {
    const result = await db.query(
      `INSERT INTO public.corrugadora_claves_material (
         clave, onda, es_doble_onda, es_dual_arch,
         liner_ext_ideal, medium_ideal, entretapa_ideal, onda2_ideal, onda_refuerzo_ideal, liner_int_ideal,
         gramaje_total_teorico, alternativas_aprobadas
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
       ON CONFLICT (clave) DO UPDATE SET
         onda = EXCLUDED.onda,
         es_doble_onda = EXCLUDED.es_doble_onda,
         es_dual_arch = EXCLUDED.es_dual_arch,
         liner_ext_ideal = EXCLUDED.liner_ext_ideal,
         medium_ideal = EXCLUDED.medium_ideal,
         entretapa_ideal = EXCLUDED.entretapa_ideal,
         onda2_ideal = EXCLUDED.onda2_ideal,
         onda_refuerzo_ideal = EXCLUDED.onda_refuerzo_ideal,
         liner_int_ideal = EXCLUDED.liner_int_ideal,
         gramaje_total_teorico = EXCLUDED.gramaje_total_teorico,
         alternativas_aprobadas = EXCLUDED.alternativas_aprobadas
       RETURNING *`,
      [
        claveClean,
        ondaNorm,
        dobleFinal,
        dualFinal,
        liner_ext_ideal || '',
        medium_ideal || '',
        dobleFinal ? (entretapa_ideal || '') : '',
        dobleFinal ? (onda2_ideal || '') : '',
        dualFinal ? (onda_refuerzo_ideal || '') : '',
        liner_int_ideal || '',
        Number(gramaje_total_teorico) || 0,
        JSON.stringify(Array.isArray(alternativas_aprobadas) ? alternativas_aprobadas : [])
      ]
    );
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =========================================================================
// 5. 🧠 MOTOR DE IA HÍBRIDO: REGLAS FÍSICAS (5 SLITTER / HASTA 7 PLANCHAS) + APRENDIZAJE PROCUSTO
// =========================================================================
const cargarConocimientoIA = async () => {
  try {
    const [resFirmas, resClavesIA] = await Promise.all([
      db.query('SELECT * FROM public.corrugadora_conocimiento_firmas'),
      db.query('SELECT * FROM public.corrugadora_conocimiento_claves')
    ]);

    const firmasClaveMap = new Map();   // key: `${bobina}|${clave}|${firma}` -> row
    const firmasGlobalMap = new Map();  // key: `${bobina}|${firma}` -> veces totales
    resFirmas.rows.forEach((r) => {
      const clv = normalizarClave(r.clave_material);
      const keyExact = `${Number(r.bobina_mm)}|${clv}|${r.firma_medidas}`;
      firmasClaveMap.set(keyExact, r);
      const keyGlob = `${Number(r.bobina_mm)}|${r.firma_medidas}`;
      firmasGlobalMap.set(keyGlob, (firmasGlobalMap.get(keyGlob) || 0) + (Number(r.veces_usada) || 0));
    });

    const perfilesClaveMap = new Map();
    resClavesIA.rows.forEach((r) => perfilesClaveMap.set(normalizarClave(r.clave_material), r));

    return { firmasClaveMap, firmasGlobalMap, perfilesClaveMap };
  } catch (e) {
    return { firmasClaveMap: new Map(), firmasGlobalMap: new Map(), perfilesClaveMap: new Map() };
  }
};

router.post('/optimizar', async (req, res) => {
  const {
  clave_objetivo,
  claves_compatibles = [],
  anchos_disponibles = [],
  trim_minimo_mm = 20,
  trim_maximo_pct = 5.5,
  demasia_planchas = 0,
  forzar_ancho_bobina = null,
  forzar_orden_id = null,
  ordenes_seleccionadas = []
} = req.body;

  try {
    const [resPendCorr, resTodasClaves, conocimiento] = await Promise.all([
      db.query('SELECT * FROM public.corrugadora_pendientes WHERE pendiente > 0 ORDER BY fecha_entrega ASC NULLS LAST, numero_orden ASC'),
      db.query('SELECT * FROM public.corrugadora_claves_material'),
      cargarConocimientoIA()
    ]);

    const clavesMap = new Map();
    resTodasClaves.rows.forEach((c) => clavesMap.set(normalizarClave(c.clave), c));

    const obtenerRecetaConFallback = (claveStr) => {
      const full = normalizarClave(claveStr);
      const base = full.split(/\s+/)[0];
      const exact = clavesMap.get(full) || null;
      const baseObj = clavesMap.get(base) || null;

      if (exact && baseObj && exact !== baseObj) {
        const tieneGramajeExacto =
          (Number(exact.liner_ext_gramaje) || 0) +
          (Number(exact.onda1_gramaje) || 0) +
          (Number(exact.liner_int_gramaje) || 0) > 0;
        if (!tieneGramajeExacto) {
          return {
            ...baseObj,
            ...exact,
            liner_ext_gramaje: baseObj.liner_ext_gramaje,
            onda1_gramaje: baseObj.onda1_gramaje,
            liner_int_gramaje: baseObj.liner_int_gramaje,
            onda2_gramaje: baseObj.onda2_gramaje,
            entretapa_gramaje: baseObj.entretapa_gramaje,
            gramaje_total_teorico: baseObj.gramaje_total_teorico
          };
        }
      }
      return exact || baseObj || buscarRecetaPorClave(clavesMap, full);
    };

    const claveInfoObj = obtenerRecetaConFallback(clave_objetivo);
    const { trazMap, ordCodMap } = await cargarMapaTrazados();

    let candidatosBase = [];
    if (resPendCorr.rows.length > 0) {
      candidatosBase = resPendCorr.rows.map(r => ({
        numero_orden: r.numero_orden,
        codigo_producto: r.codigo_producto,
        trazados: resolverTrazado(trazMap, ordCodMap, r.codigo_producto, r.numero_orden),
        cliente: r.cliente,
        producto_descripcion: r.descripcion,
        clave_material: normalizarClave(r.clave_material),
        ancho_mm: Number(r.ancho_mm) || 0,
        largo_mm: Number(r.largo_mm) || 0,
        bocas: 1,
        planchas_necesarias: Number(r.pendiente) || 0,
        fecha_entrega: r.fecha_entrega
      }));
    } else {
      const resOrd = await db.query(`
        SELECT
          o.numero_orden, COALESCE(NULLIF(o.cliente, ''), p.cliente, 'Sin cliente') AS cliente,
          COALESCE(NULLIF(o.descripcion_producto, ''), p.descripcion, 'Sin descripción') AS producto_descripcion,
          GREATEST(0, COALESCE(o.cantidad_programada, 0) - COALESCE(o.cantidad_fabricada, 0)) AS cantidad_pendiente,
          COALESCE(o.largo, p.largo_mm, 0) AS largo_mm, COALESCE(o.ancho, p.ancho_mm, 0) AS ancho_mm,
          COALESCE(p.bocas, 1) AS bocas,
          COALESCE(NULLIF(p.material, ''), NULLIF(o.plancha, ''), 'SIN_CLAVE') AS clave_raw,
          o.fecha_entrega
        FROM ordenes_produccion o
        LEFT JOIN maestro_productos p ON TRIM(o.codigo_producto) = TRIM(p.codigo_producto)
        WHERE TRIM(LOWER(COALESCE(o.estado, 'pendiente'))) IN ('pendiente', 'habilitada', 'finalizada parcial')
          AND GREATEST(0, COALESCE(o.cantidad_programada, 0) - COALESCE(o.cantidad_fabricada, 0)) > 0
      `);
      candidatosBase = resOrd.rows.map(r => {
        const bocas = Math.max(1, Number(r.bocas) || 1);
        return {
          numero_orden: r.numero_orden,
          cliente: r.cliente,
          producto_descripcion: r.producto_descripcion,
          clave_material: normalizarClave(r.clave_raw),
          ancho_mm: Number(r.ancho_mm) || 0,
          largo_mm: Number(r.largo_mm) || 0,
          bocas,
          planchas_necesarias: Math.ceil((Number(r.cantidad_pendiente) || 0) / bocas),
          fecha_entrega: r.fecha_entrega
        };
      });
    }

    const clavesFiltro = new Set(
      [clave_objetivo, ...(Array.isArray(claves_compatibles) ? claves_compatibles : [])]
        .filter(Boolean)
        .map(normalizarClave)
    );

    const seleccionSet = new Set(
      (Array.isArray(ordenes_seleccionadas) ? ordenes_seleccionadas : []).map(Number)
    );

    const forzarNum = forzar_orden_id ? Number(forzar_orden_id) : null;
    // Si solo quedó tildada la orden prioritaria, igual permite cruzarla contra el resto de la clave para buscarle pareja
    const usarFiltroSeleccion =
      seleccionSet.size > 0 &&
      !(forzarNum && seleccionSet.size === 1 && seleccionSet.has(forzarNum));

    const candidatos = candidatosBase
      .filter(p => p.ancho_mm > 100 && p.largo_mm > 100 && p.planchas_necesarias > 0)
      .filter(p => clavesFiltro.size === 0 || clavesFiltro.has(p.clave_material))
      .filter(p => !usarFiltroSeleccion || seleccionSet.has(Number(p.numero_orden)));

    if (candidatos.length === 0) {
      return res.json({ propuestas: [], total_candidatos: 0, mensaje: 'No hay pedidos pendientes con medidas válidas para esta clave.' });
    }

    let bobinas = Array.isArray(anchos_disponibles) && anchos_disponibles.length > 0
      ? anchos_disponibles.map(Number).filter(n => n > 0)
      : ANCHOS_BASE_DEFAULT;

    if (forzar_ancho_bobina) bobinas = [Number(forzar_ancho_bobina)];

    // ⭐ Si hay orden prioritaria, va primera en la lista para que NUNCA quede afuera del cupo
    const candidatosOrdenados = forzarNum
      ? [...candidatos].sort(
          (a, b) => (Number(b.numero_orden) === forzarNum ? 1 : 0) - (Number(a.numero_orden) === forzarNum ? 1 : 0)
        )
      : candidatos;

    // 🎯 Orden Pivote: si hay orden prioritaria manda ella; si no, la de mayor metros pendientes
    const ordenPivote =
      (forzarNum && candidatosOrdenados.find(c => Number(c.numero_orden) === forzarNum)) ||
      [...candidatosOrdenados].sort((a, b) => {
        const mA = (a.planchas_necesarias * a.largo_mm) / 1000;
        const mB = (b.planchas_necesarias * b.largo_mm) / 1000;
        return mB - mA;
      })[0];
    const idPivote = ordenPivote ? Number(ordenPivote.numero_orden) : null;

    const redondear50m = (mts) => Math.max(100, Math.round(Number(mts || 0) / 50) * 50);
    const pool = candidatosOrdenados.slice(0, 35);
    const propuestasCrudas = [];

    const evaluarCombinacion = (bobina, pistas) => {
      // 🛑 RESTRICCIÓN 1: Slitter máx. 5 salidas físicas (hasta 7 planchas/corte usando 1 o 2 tiras dobles Reproceso ×2)
      const salidasTotales = pistas.reduce((acc, p) => acc + p.salidas, 0);
      if (salidasTotales < 1 || salidasTotales > 7) return;

      // 🛑 RESTRICCIÓN 2: Guillotina máx. 2 largos diferentes
      const largosUnicos = new Set(pistas.map(p => p.orden.largo_mm));
      if (largosUnicos.size > 2) return;

      const anchoUsado = pistas.reduce((acc, p) => acc + (p.orden.ancho_mm * p.salidas), 0);
      const trimMm = bobina - anchoUsado;

      const clavePista = normalizarClave(pistas[0].orden.clave_material);
      const perfilClave = conocimiento.perfilesClaveMap.get(clavePista) || null;
      const esSimpleFazORollo = Boolean(
        perfilClave?.permite_trim_cero ||
        pistas.every(p => normalizarClave(p.orden.clave_material).startsWith('TSF') || Number(p.orden.largo_mm) >= 10000)
      );
      const trimMinEfectivo = esSimpleFazORollo ? 0 : Number(trim_minimo_mm);
      if (trimMm < trimMinEfectivo) return;

      const trimPct = Number(((trimMm / bobina) * 100).toFixed(2));
      const incluyePivote = Boolean(idPivote && pistas.some(p => Number(p.orden.numero_orden) === idPivote));
      const topeAprendido = perfilClave?.trim_p90_pct ? Math.min(7.5, Number(perfilClave.trim_p90_pct)) : 6.5;
      const topeTrimEfectivo = incluyePivote ? Math.max(Number(trim_maximo_pct), topeAprendido) : Number(trim_maximo_pct);
      if (trimPct > topeTrimEfectivo) return;

      const demasiaFija = Math.max(0, Number(demasia_planchas) || 0);
const metrosPorPista = pistas.map(p => ({
  ...p,
  metros_ideales: Math.ceil(((p.orden.planchas_necesarias + demasiaFija) / p.salidas) * (p.orden.largo_mm / 1000))
}));

      const metrosCrudos = Math.min(...metrosPorPista.map(m => m.metros_ideales));
      const metrosCorrida = redondear50m(metrosCrudos);

      const recetaPista = obtenerRecetaConFallback(clavePista) || claveInfoObj;
      const gramajeEfectivoM2 = calcularGramajeEfectivoClave(recetaPista);
      const consumoEstimadoKg = Math.round((bobina / 1000) * metrosCorrida * (gramajeEfectivoM2 / 1000));

      let desbalanceTotalPct = 0;
      const detalleCrudo = metrosPorPista.map(p => {
        const planchasAProducir = Math.floor((metrosCorrida * 1000) / p.orden.largo_mm) * p.salidas;
        const cumplimientoPct = Math.min(150, Math.round((planchasAProducir / p.orden.planchas_necesarias) * 100));
        desbalanceTotalPct += Math.abs(100 - Math.min(100, cumplimientoPct));

        return {
          numero_orden: p.orden.numero_orden,
          codigo_producto: p.orden.codigo_producto || '',
          trazados: p.orden.trazados ?? resolverTrazado(trazMap, ordCodMap, p.orden.codigo_producto, p.orden.numero_orden),
          cliente: p.orden.cliente,
          producto_descripcion: p.orden.producto_descripcion,
          clave_material: p.orden.clave_material,
          ancho_mm: p.orden.ancho_mm,
          largo_mm: p.orden.largo_mm,
          salidas: p.salidas,
          ancho_ocupado_mm: p.orden.ancho_mm * p.salidas,
          planchas_necesarias: p.orden.planchas_necesarias,
          planchas_tirada: planchasAProducir,
          cumplimiento_pct: cumplimientoPct
        };
      });

      const pistasConReproceso = asignarReprocesoSlitter(detalleCrudo);
      if (!pistasConReproceso) return;

      const requiereReproceso = salidasTotales > 5;
      const firmaMedidas = armarFirmaMedidas(pistasConReproceso);

      // 🧠 Consulta a la Base de Conocimiento (Aprendizaje Procusto + NEXO)
      const histClave = conocimiento.firmasClaveMap.get(`${bobina}|${clavePista}|${firmaMedidas}`);
      const vecesExacta = Number(histClave?.veces_usada) || 0;
      const vecesGlobal = Number(conocimiento.firmasGlobalMap.get(`${bobina}|${firmaMedidas}`)) || 0;
      const validadoVeces = vecesExacta > 0 ? vecesExacta : vecesGlobal;

      // 🧠 Score IA calibrado con reglas físicas + experiencia histórica
      let scoreBruto = 100 - (trimPct * 11) - ((desbalanceTotalPct / pistas.length) * 0.22);
      if (perfilClave && Number(perfilClave.bobina_dominante_mm) === bobina) scoreBruto += 5;
      else if (bobina === 2050 || bobina === 2150) scoreBruto += 4;
      if (incluyePivote) scoreBruto += 6;
      if (pistas.length >= 2) scoreBruto += 3;
      if (metrosCorrida >= 1000) scoreBruto += 3;
      if (requiereReproceso && trimPct <= 3.5) scoreBruto += 2;

      if (vecesExacta > 0) {
        scoreBruto += Math.min(12, 4 + Math.floor(Math.log2(vecesExacta + 1) * 2));
      } else if (vecesGlobal > 0) {
        scoreBruto += Math.min(6, 2 + Math.floor(Math.log2(vecesGlobal + 1)));
      }

      const pistaPrioritaria = forzarNum
        ? pistasConReproceso.find(p => Number(p.numero_orden) === forzarNum)
        : null;
      if (pistaPrioritaria) {
        scoreBruto += 12;
        if (pistaPrioritaria.cumplimiento_pct >= 95 && pistaPrioritaria.cumplimiento_pct <= 115) {
          scoreBruto += 10; // Premia cerrar la orden prioritaria al 100% de un tiro
        }
      }

      const scoreIA = Math.max(10, Math.min(99, Math.round(scoreBruto)));
      const firma = `${bobina}|` + pistasConReproceso.map(d => `${d.numero_orden}x${d.salidas}`).sort().join('+');

      propuestasCrudas.push({
        firma,
        firma_medidas: firmaMedidas,
        score_ia: scoreIA,
        score_orden: Number(scoreBruto.toFixed(2)),
        validado_procusto_veces: validadoVeces,
        validado_misma_clave: vecesExacta > 0,
        clave_material: clavePista,
        ancho_bobina_mm: bobina,
        ancho_utilizado_mm: anchoUsado,
        trim_mm: trimMm,
        trim_porcentaje: trimPct,
        metros_lineales: metrosCorrida,
        consumo_estimado_kg: consumoEstimadoKg,
        total_salidas: salidasTotales,
        salidas_slitter_fisicas: Math.min(5, salidasTotales),
        requiere_retroceso_corte: requiereReproceso,
        requiere_reproceso_manual: requiereReproceso,
        incluye_orden_pivote: incluyePivote,
        pistas: pistasConReproceso
      });
    };

    for (const bobina of bobinas) {
      for (let i = 0; i < pool.length; i++) {
        const ordA = pool[i];
        if (!forzar_orden_id || Number(ordA.numero_orden) === Number(forzar_orden_id)) {
          for (let sA = 1; sA <= 7; sA++) {
            evaluarCombinacion(bobina, [{ orden: ordA, salidas: sA }]);
          }
        }
        for (let j = i + 1; j < pool.length; j++) {
          const ordB = pool[j];
          if (forzar_orden_id && Number(ordA.numero_orden) !== Number(forzar_orden_id) && Number(ordB.numero_orden) !== Number(forzar_orden_id)) {
            continue;
          }
          for (let sA = 1; sA <= 6; sA++) {
            for (let sB = 1; sB <= 6; sB++) {
              if (sA + sB <= 7) {
                evaluarCombinacion(bobina, [{ orden: ordA, salidas: sA }, { orden: ordB, salidas: sB }]);
              }
            }
          }
        }
      }
    }

    const unicasMap = new Map();
    propuestasCrudas.forEach(prop => {
      if (!unicasMap.has(prop.firma)) unicasMap.set(prop.firma, prop);
    });

    const topPropuestas = Array.from(unicasMap.values())
      .sort((a, b) => (b.score_orden - a.score_orden) || (a.trim_porcentaje - b.trim_porcentaje))
      .slice(0, 25);

    res.json({ propuestas: topPropuestas, total_candidatos: candidatos.length });
  } catch (error) {
    res.status(500).json({ error: 'Error al optimizar combinaciones: ' + error.message });
  }
});

// Helper: calcula cuántos días faltan desde hoy hasta fecha_entrega (soporta DD/MM/YYYY y YYYY-MM-DD)
const calcularDiasHastaEntrega = (fechaStr) => {
  if (!fechaStr) return null;
  const txt = String(fechaStr).trim();
  let dt = null;

  const mDMY = txt.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (mDMY) {
    let anio = Number(mDMY[3]);
    if (anio < 100) anio += 2000;
    dt = new Date(anio, Number(mDMY[2]) - 1, Number(mDMY[1]));
  } else {
    const mISO = txt.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (mISO) {
      dt = new Date(Number(mISO[1]), Number(mISO[2]) - 1, Number(mISO[3]));
    }
  }
  if (!dt || Number.isNaN(dt.getTime())) return null;

  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  dt.setHours(0, 0, 0, 0);
  return Math.round((dt.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24));
};

// 🧠 Armar Plan Completo en Cascada (Rescate Huérfana + Escalera Semanal + Cierre Fusionado + Cero Seteo + Memoria Procusto)
router.post('/plan-completo', async (req, res) => {
  try {
    const {
  ordenes = [],
  ordenes_futuras = [],
  orden_prioritaria_id = null,
  bobinas = [2050, 2150],
  trim_maximo_pct = 5.5,
  demasia_planchas = 0,
  gramaje_m2 = 420
} = req.body;

    if (!Array.isArray(ordenes) || ordenes.length === 0) {
      return res.status(400).json({ error: 'Seleccioná al menos 1 orden para armar el plan completo.' });
    }

    const conocimiento = await cargarConocimientoIA();

    const bobinasActivas = (Array.isArray(bobinas) && bobinas.length > 0 ? bobinas : [2050, 2150])
      .map(Number)
      .filter(b => b >= 1000);

    const getTopeSobreproduccion = (cajas) => {
      if (cajas >= 5000) return 105;
      if (cajas >= 2000) return 110;
      return 120;
    };

    const redondear50Arriba = (m) => Math.max(50, Math.ceil(m / 50) * 50);

    const mapearSaldo = (o, esAdelanto = false) => {
      const demasiaFija = Math.max(0, Number(demasia_planchas) || 0);
      const metaPlanchas = planchas + demasiaFija;
      const topePct = getTopeSobreproduccion(cajas);
      const topePlanchasMax = Math.round(planchas * (topePct / 100)) + demasiaFija;
      const planchas = Math.max(1, Number(o.planchas_necesarias || o.pendiente || o.cantidad_pendiente || 0));
      const cajas = Math.max(1, Number(o.cantidad_cajas || o.cajas || planchas));
      const dias = calcularDiasHastaEntrega(o.fecha_entrega);
      let nivelHorizonte = 0; // 0 = hoy (tildado), 1 = Vencida/Esta Sem. (<=7d), 2 = Sem. Próxima (8..14d), 3 = 3ra Sem. (15..21d)
      if (esAdelanto) {
        if (dias !== null && dias <= 7) nivelHorizonte = 1;
        else if (dias !== null && dias >= 8 && dias <= 14) nivelHorizonte = 2;
        else if (dias !== null && dias >= 15 && dias <= 21) nivelHorizonte = 3;
        else nivelHorizonte = 99;
      }

      return {
        ...o,
        numero_orden: Number(o.numero_orden),
        ancho_mm: Number(o.ancho_mm),
        largo_mm: Number(o.largo_mm),
        planchas_originales: planchas,
        cajas_originales: cajas,
        meta_planchas: metaPlanchas,
        tope_planchas_max: topePlanchasMax,
        restante: metaPlanchas,
        producido: 0,
        tope_pct: getTopeSobreproduccion(cajas),
        es_adelanto: esAdelanto,
        dias_entrega: dias,
        nivel_horizonte: nivelHorizonte
      };
    };

    const saldos = ordenes.map(o => mapearSaldo(o, false)).filter(o => o.ancho_mm > 0 && o.largo_mm > 0);
    const idsHoy = new Set(saldos.map(s => s.numero_orden));

    const futurasSaldos = (Array.isArray(ordenes_futuras) ? ordenes_futuras : [])
      .filter(o => !idsHoy.has(Number(o.numero_orden)))
      .map(o => mapearSaldo(o, true))
      .filter(o => o.ancho_mm > 0 && o.largo_mm > 0 && [1, 2, 3].includes(o.nivel_horizonte));

    const tramos = [];
    const MAX_TRAMOS = 25;
    let m2BrutoAcum = 0;
    let m2RefileAcum = 0;

    for (let paso = 1; paso <= MAX_TRAMOS; paso++) {
      const activos = saldos.filter(s => s.restante > 0);
      if (activos.length === 0) break;

      const idPrioritaria = orden_prioritaria_id ? Number(orden_prioritaria_id) : null;
      const prioritariaActiva = idPrioritaria
        ? activos.find(a => a.numero_orden === idPrioritaria) || null
        : null;
      const pivote =
        prioritariaActiva ||
        [...activos].sort((a, b) => (b.restante * b.largo_mm) - (a.restante * a.largo_mm))[0];

      // 🛟 Detectar Órdenes Huérfanas (si quedan solas al final, exceden max(trim_maximo_pct, 7.5%))
      const huerfanasSet = new Set();
      activos.forEach(a => {
        const mejorSolo = Math.min(
          ...bobinasActivas.map(b => {
            const maxSal = Math.min(7, Math.floor(b / a.ancho_mm));
            if (maxSal < 1) return 99;
            return ((b - maxSal * a.ancho_mm) / b) * 100;
          })
        );
        if (mejorSolo > Math.max(Number(trim_maximo_pct), 7.5)) {
          huerfanasSet.add(a.numero_orden);
        }
      });

      const huerfanaChica = huerfanasSet.size > 0
        ? [...activos]
            .filter(a => huerfanasSet.has(a.numero_orden))
            .sort((a, b) => (a.restante * a.largo_mm) - (b.restante * b.largo_mm))[0]?.numero_orden
        : null;

      const tramoPrevio = tramos.length > 0 ? tramos[tramos.length - 1] : null;
      const bobinaAnterior = tramoPrevio ? tramoPrevio.ancho_bobina_mm : null;
      const firmaAnterior = tramoPrevio ? tramoPrevio.firma_medidas : null;

      // 1) Evaluador normal sobre los pedidos tildados de HOY
      const buscarMejorTramoHoy = (topeTrimForzado, permitirToleranciaGlobal = false) => {
        let mejor = null;

        const evaluar = (bobina, pistas) => {
          const salidasTot = pistas.reduce((s, p) => s + p.salidas, 0);
          if (salidasTot < 1 || salidasTot > 7) return;

          const anchoUsado = pistas.reduce((s, p) => s + p.orden.ancho_mm * p.salidas, 0);
          const trimMm = bobina - anchoUsado;
          const claveTramo = normalizarClave(pistas[0].orden.clave_material);
          const perfilClave = conocimiento.perfilesClaveMap.get(claveTramo) || null;
          const esSFORollo = Boolean(
            perfilClave?.permite_trim_cero ||
            pistas.every(p => normalizarClave(p.orden.clave_material).startsWith('TSF') || Number(p.orden.largo_mm) >= 10000)
          );
          if (trimMm < (esSFORollo ? 0 : 20)) return;

          const trimPct = Number(((trimMm / bobina) * 100).toFixed(2));
          const incluyePivote = pistas.some(p => p.orden.numero_orden === pivote.numero_orden);

          const metas = pistas.map(p => ({  
            ...p,
            metros_req: Math.ceil((p.orden.restante / p.salidas) * (p.orden.largo_mm / 1000))
          }));

          const metrosMin = redondear50Arriba(Math.min(...metas.map(m => m.metros_req)));
          const metrosMax = redondear50Arriba(Math.max(...metas.map(m => m.metros_req)));

          let metrosCorrida = metrosMin;
          let fusionaCierre = false;
          if (pistas.length === 2 && metrosMax > metrosMin) {
            const todasDentroTope = metas.every(p => {
              const prod = Math.floor((metrosMax * 1000) / p.orden.largo_mm) * p.salidas;
              return (p.orden.producido + prod) <= p.orden.tope_planchas_max;
            });
            if (todasDentroTope) {
              metrosCorrida = metrosMax;
              fusionaCierre = true;
            }
          }

          let topeTrim = Number(topeTrimForzado);
          if (permitirToleranciaGlobal) {
            const m2BrutoNuevo = m2BrutoAcum + (bobina / 1000) * metrosCorrida;
            const m2RefileNuevo = m2RefileAcum + (trimMm / 1000) * metrosCorrida;
            const trimGlobalProy = m2BrutoNuevo > 0 ? (m2RefileNuevo / m2BrutoNuevo) * 100 : trimPct;
            const topeP90 = perfilClave?.trim_p90_pct ? Math.min(7.5, Number(perfilClave.trim_p90_pct)) : 6.8;
            if (trimGlobalProy <= Number(trim_maximo_pct) && incluyePivote) {
              topeTrim = Math.max(topeTrim, topeP90);
            }
          }
          if (trimPct > topeTrim) return;

          let excesoTope = 0;
          let cierraAlguna = 0;
          let cierraHuerfanaChica = false;
          const detalleCrudo = metas.map(p => {
            const planchasTirada = Math.floor((metrosCorrida * 1000) / p.orden.largo_mm) * p.salidas;
            const totalAcum = p.orden.producido + planchasTirada;
            const pctAcum = Math.round((totalAcum / p.orden.planchas_originales) * 100);
            if (pctAcum > p.orden.tope_pct) excesoTope += (pctAcum - p.orden.tope_pct);
            if (totalAcum >= p.orden.meta_planchas) {
              cierraAlguna += 1;
              if (huerfanaChica && p.orden.numero_orden === huerfanaChica) cierraHuerfanaChica = true;
            }

            return {
              numero_orden: p.orden.numero_orden,
              codigo_producto: p.orden.codigo_producto || '',
              clave_material: p.orden.clave_material || '',
              cliente: p.orden.cliente,
              producto_descripcion: p.orden.producto_descripcion,
              fecha_entrega: p.orden.fecha_entrega || '',
              ancho_mm: p.orden.ancho_mm,
              largo_mm: p.orden.largo_mm,
              salidas: p.salidas,
              ancho_ocupado_mm: p.orden.ancho_mm * p.salidas,
              planchas_necesarias: p.orden.planchas_originales,
              planchas_tirada: planchasTirada,
              cumplimiento_pct: pctAcum,
              cumplimiento_acum_pct: pctAcum,
              tope_pct: p.orden.tope_pct,
              es_adelanto: false,
              nivel_horizonte: 0
            };
          });

          const pistasTramo = asignarReprocesoSlitter(detalleCrudo);
          if (!pistasTramo) return;

          const firmaMedidas = armarFirmaMedidas(pistasTramo);
          const mismoSeteoSlitter = Boolean(bobinaAnterior === bobina && firmaAnterior && firmaAnterior === firmaMedidas);
          const histExact = conocimiento.firmasClaveMap.get(`${bobina}|${claveTramo}|${firmaMedidas}`);
          const vecesProcusto = Number(histExact?.veces_usada) || Number(conocimiento.firmasGlobalMap.get(`${bobina}|${firmaMedidas}`)) || 0;

          const cantHuerfanas = pistas.filter(p => huerfanasSet.has(p.orden.numero_orden)).length;
          const rescataHuerfanaChica = Boolean(huerfanaChica && pistas.length === 2 && pistas.some(p => p.orden.numero_orden === huerfanaChica));

          let score = 100 - (trimPct * 11) - (excesoTope * 2.5);
          if (pistas.length === 2) {
            score += 4;
            if (cantHuerfanas === 2) score += 28; // Rescata 2 órdenes difíciles juntas
            if (rescataHuerfanaChica) {
              score += 25; // Absorbe la orden huérfana chica antes de quedarse sin pareja
              if (cierraHuerfanaChica) {
                score += 12 + Math.max(0, 15 - (metrosCorrida / 250));
              }
            }
          }

          const incluyePrioritaria = Boolean(
            prioritariaActiva && pistas.some(p => p.orden.numero_orden === prioritariaActiva.numero_orden)
          );
          if (incluyePrioritaria) score += 150; // ⭐ Prioridad absoluta en Tramo 1 hasta cerrarla

          if (incluyePivote) score += 10;
          if (fusionaCierre) score += 12;
          if (cierraAlguna > 0) score += 4 * cierraAlguna;
          if (perfilClave && Number(perfilClave.bobina_dominante_mm) === bobina) score += 4;
          else if (bobina === 2050 || bobina === 2150) score += 2;
          if (salidasTot >= 6 && trimPct <= 3.5) score += 3;
          if (bobinaAnterior && bobina === bobinaAnterior) score += 12;
          if (mismoSeteoSlitter) score += 14;
          if (bobinaAnterior && bobina !== bobinaAnterior && metrosCorrida < 1000) score -= 18;
          if (vecesProcusto > 0) score += Math.min(10, 3 + Math.floor(Math.log2(vecesProcusto + 1) * 2));

          if (!mejor || score > mejor.score_orden) {
            mejor = {
              tramo: paso,
              clave_material: claveTramo,
              firma_medidas: firmaMedidas,
              cero_seteo_slitter: mismoSeteoSlitter,
              rescata_huerfana: rescataHuerfanaChica,
              nivel_adelanto: 0,
              sugerir_esquinero: trimMm >= 180,
              validado_procusto_veces: vecesProcusto,
              score: Math.round(score),
              score_orden: score,
              ancho_bobina_mm: bobina,
              ancho_utilizado_mm: anchoUsado,
              trim_mm: trimMm,
              trim_porcentaje: trimPct,
              metros_lineales: metrosCorrida,
              consumo_estimado_kg: Math.round((bobina / 1000) * metrosCorrida * (Number(gramaje_m2) / 1000)),
              total_salidas: salidasTot,
              salidas_slitter_fisicas: Math.min(5, salidasTot),
              requiere_reproceso_manual: salidasTot > 5,
              fusiona_cierre: fusionaCierre,
              incluye_orden_pivote: incluyePivote,
              incluye_prioritaria: incluyePrioritaria,
              pistas: pistasTramo
            };
          }
        };

        for (const bobina of bobinasActivas) {
          for (let i = 0; i < activos.length; i++) {
            const o1 = activos[i];
            const maxS1 = Math.min(7, Math.floor(bobina / o1.ancho_mm));
            for (let s1 = 1; s1 <= maxS1; s1++) {
              evaluar(bobina, [{ orden: o1, salidas: s1 }]);
            }
          }
          for (let i = 0; i < activos.length; i++) {
            for (let j = i + 1; j < activos.length; j++) {
              const o1 = activos[i];
              const o2 = activos[j];
              const maxS1 = Math.min(6, Math.floor((bobina - o2.ancho_mm) / o1.ancho_mm));
              for (let s1 = 1; s1 <= maxS1; s1++) {
                const maxS2 = Math.min(7 - s1, Math.floor((bobina - s1 * o1.ancho_mm) / o2.ancho_mm));
                for (let s2 = 1; s2 <= maxS2; s2++) {
                  evaluar(bobina, [{ orden: o1, salidas: s1 }, { orden: o2, salidas: s2 }]);
                }
              }
            }
          }
        }
        return mejor;
      };

      // 2) 📅 Escalera de Horizonte: Rescate con Esta Semana (1), Semana Próxima (2) o Tercera Semana (3)
      // Regla a prueba de errores: corre los metros que necesita HOY (fusionando cierre solo si el adelantado entra en su tope)
      const buscarRescateFuturo = (nivelObjetivo, topeTrimPct) => {
        const candidatasFuturas = futurasSaldos.filter(f => f.nivel_horizonte === nivelObjetivo && f.restante > 0);
        if (candidatasFuturas.length === 0) return null;

        let mejor = null;
        for (const bobina of bobinasActivas) {
          for (const ordHoy of activos) {
            for (const ordFut of candidatasFuturas) {
              const maxS1 = Math.min(6, Math.floor((bobina - ordFut.ancho_mm) / ordHoy.ancho_mm));
              for (let s1 = 1; s1 <= maxS1; s1++) {
                const maxS2 = Math.min(7 - s1, Math.floor((bobina - s1 * ordHoy.ancho_mm) / ordFut.ancho_mm));
                for (let s2 = 1; s2 <= maxS2; s2++) {
                  const salidasTot = s1 + s2;
                  const anchoUsado = s1 * ordHoy.ancho_mm + s2 * ordFut.ancho_mm;
                  const trimMm = bobina - anchoUsado;
                  if (trimMm < 20) continue;
                  const trimPct = Number(((trimMm / bobina) * 100).toFixed(2));
                  if (trimPct > topeTrimPct) continue;

                  const metrosHoy = redondear50Arriba(Math.ceil((ordHoy.restante / s1) * (ordHoy.largo_mm / 1000)));
                  const metrosFut = redondear50Arriba(Math.ceil((ordFut.restante / s2) * (ordFut.largo_mm / 1000)));

                  let metrosCorrida = Math.min(metrosHoy, metrosFut);
                  let fusionaCierreFut = false;
                  // Si estirar hasta metrosHoy evita un micro-tramo y el pedido adelantado entra en su tope comercial, fusiona el cierre
                  if (metrosHoy > metrosFut) {
                    const prodFutEst = Math.floor((metrosHoy * 1000) / ordFut.largo_mm) * s2;
                    const pctFutEst = Math.round(((ordFut.producido + prodFutEst) / ordFut.planchas_originales) * 100);
                    if (pctFutEst <= ordFut.tope_pct) {
                      metrosCorrida = metrosHoy;
                      fusionaCierreFut = true;
                    }
                  }

                  const prodHoy = Math.floor((metrosCorrida * 1000) / ordHoy.largo_mm) * s1;
                  const prodFut = Math.floor((metrosCorrida * 1000) / ordFut.largo_mm) * s2;
                  const pctHoyAcum = Math.round(((ordHoy.producido + prodHoy) / ordHoy.planchas_originales) * 100);
                  const pctFutAcum = Math.round(((ordFut.producido + prodFut) / ordFut.planchas_originales) * 100);
                  if (pctFutAcum > ordFut.tope_pct) continue;

                  const detalleCrudo = [
                    {
                      numero_orden: ordHoy.numero_orden,
                      codigo_producto: ordHoy.codigo_producto || '',
                      clave_material: ordHoy.clave_material || '',
                      cliente: ordHoy.cliente,
                      producto_descripcion: ordHoy.producto_descripcion,
                      fecha_entrega: ordHoy.fecha_entrega || '',
                      ancho_mm: ordHoy.ancho_mm,
                      largo_mm: ordHoy.largo_mm,
                      salidas: s1,
                      ancho_ocupado_mm: ordHoy.ancho_mm * s1,
                      planchas_necesarias: ordHoy.planchas_originales,
                      planchas_tirada: prodHoy,
                      cumplimiento_pct: pctHoyAcum,
                      cumplimiento_acum_pct: pctHoyAcum,
                      tope_pct: ordHoy.tope_pct,
                      es_adelanto: false,
                      nivel_horizonte: 0
                    },
                    {
                      numero_orden: ordFut.numero_orden,
                      codigo_producto: ordFut.codigo_producto || '',
                      clave_material: ordFut.clave_material || '',
                      cliente: ordFut.cliente,
                      producto_descripcion: ordFut.producto_descripcion,
                      fecha_entrega: ordFut.fecha_entrega || '',
                      ancho_mm: ordFut.ancho_mm,
                      largo_mm: ordFut.largo_mm,
                      salidas: s2,
                      ancho_ocupado_mm: ordFut.ancho_mm * s2,
                      planchas_necesarias: ordFut.planchas_originales,
                      planchas_tirada: prodFut,
                      cumplimiento_pct: pctFutAcum,
                      cumplimiento_acum_pct: pctFutAcum,
                      tope_pct: ordFut.tope_pct,
                      es_adelanto: true,
                      nivel_horizonte: nivelObjetivo
                    }
                  ];

                  const pistasTramo = asignarReprocesoSlitter(detalleCrudo);
                  if (!pistasTramo) continue;

                  const claveTramo = normalizarClave(ordHoy.clave_material);
                  const firmaMedidas = armarFirmaMedidas(pistasTramo);
                  const histExact = conocimiento.firmasClaveMap.get(`${bobina}|${claveTramo}|${firmaMedidas}`);
                  const vecesProcusto = Number(histExact?.veces_usada) || Number(conocimiento.firmasGlobalMap.get(`${bobina}|${firmaMedidas}`)) || 0;

                  let score = 100 - (trimPct * 12);
                  if (bobinaAnterior && bobina === bobinaAnterior) score += 14;
                  if (prodHoy >= ordHoy.restante) score += 12; // Cierra el pedido de hoy en 1 tiro
                  if (ordFut.dias_entrega !== null) score += Math.max(0, 14 - ordFut.dias_entrega) * 0.5; // Prefiere la fecha más cercana
                  if (vecesProcusto > 0) score += Math.min(8, 2 + Math.floor(Math.log2(vecesProcusto + 1) * 2));
                  if (fusionaCierreFut) score += 10;

                  const incluyePrioritariaFut = Boolean(
                    prioritariaActiva && ordHoy.numero_orden === prioritariaActiva.numero_orden
                  );
                  if (incluyePrioritariaFut) score += 150;

                  if (!mejor || score > mejor.score_orden) {
                    mejor = {
                      tramo: paso,
                      clave_material: claveTramo,
                      firma_medidas: firmaMedidas,
                      cero_seteo_slitter: Boolean(bobinaAnterior === bobina && firmaAnterior && firmaAnterior === firmaMedidas),
                      rescata_huerfana: true,
                      nivel_adelanto: nivelObjetivo,
                      fecha_adelanto: ordFut.fecha_entrega || '',
                      sugerir_esquinero: false,
                      validado_procusto_veces: vecesProcusto,
                      score: Math.round(score),
                      score_orden: score,
                      ancho_bobina_mm: bobina,
                      ancho_utilizado_mm: anchoUsado,
                      trim_mm: trimMm,
                      trim_porcentaje: trimPct,
                      metros_lineales: metrosCorrida,
                      consumo_estimado_kg: Math.round((bobina / 1000) * metrosCorrida * (Number(gramaje_m2) / 1000)),
                      total_salidas: salidasTot,
                      salidas_slitter_fisicas: Math.min(5, salidasTot),
                      requiere_reproceso_manual: salidasTot > 5,
                      fusiona_cierre: fusionaCierreFut,
                      incluye_orden_pivote: ordHoy.numero_orden === pivote.numero_orden,
                      incluye_prioritaria: incluyePrioritariaFut,
                      pistas: pistasTramo
                    };
                  }
                }
              }
            }
          }
        }
        return mejor;
      };

      // 🎯 ESCALERA DE DECISIÓN:
      // 1) Hoy (tildados) -> 2) Vencidas/Esta Sem. (<=7d) -> 3) Sem. Próxima (8-14d) -> 4) 3ra Sem. (15-21d) -> 5) Fallback hoy
      const topeEstricto = Number(trim_maximo_pct);
      const elegido =
        buscarMejorTramoHoy(topeEstricto, false) ||
        buscarRescateFuturo(1, topeEstricto) ||
        buscarRescateFuturo(2, topeEstricto) ||
        buscarRescateFuturo(3, topeEstricto) ||
        buscarMejorTramoHoy(topeEstricto, true) ||
        buscarMejorTramoHoy(12, false) ||
        buscarMejorTramoHoy(25, false);

      if (!elegido) break;

      tramos.push(elegido);
      m2BrutoAcum += (elegido.ancho_bobina_mm / 1000) * elegido.metros_lineales;
      m2RefileAcum += (elegido.trim_mm / 1000) * elegido.metros_lineales;

      for (const p of elegido.pistas) {
        const refHoy = saldos.find(s => s.numero_orden === p.numero_orden);
        if (refHoy) {
          refHoy.producido += p.planchas_tirada;
          refHoy.restante = Math.max(0, refHoy.meta_planchas - refHoy.producido);
        } else {
          const refFut = futurasSaldos.find(s => s.numero_orden === p.numero_orden);
          if (refFut) {
            refFut.producido += p.planchas_tirada;
            refFut.restante = Math.max(0, refFut.meta_planchas - refFut.producido);
          }
        }
      }
    }

    const totalMetros = tramos.reduce((s, t) => s + t.metros_lineales, 0);
    const totalM2Bruto = tramos.reduce((s, t) => s + (t.ancho_bobina_mm / 1000) * t.metros_lineales, 0);
    const totalM2Refile = tramos.reduce((s, t) => s + (t.trim_mm / 1000) * t.metros_lineales, 0);
    const trimGlobalPct = totalM2Bruto > 0 ? Number(((totalM2Refile / totalM2Bruto) * 100).toFixed(2)) : 0;
    const totalKg = tramos.reduce((s, t) => s + t.consumo_estimado_kg, 0);

    const futurasUsadas = futurasSaldos.filter(f => f.producido > 0);
    const resumenPedidos = [...saldos, ...futurasUsadas].map(s => ({
      numero_orden: s.numero_orden,
      cliente: s.cliente,
      fecha_entrega: s.fecha_entrega || '',
      es_adelanto: Boolean(s.es_adelanto),
      nivel_horizonte: s.nivel_horizonte || 0,
      planchas_originales: s.planchas_originales,
      cajas_originales: s.cajas_originales,
      producido: s.producido,
      cumplimiento_pct: Math.round((s.producido / s.planchas_originales) * 100),
      tope_pct: s.tope_pct,
      cumplido: s.producido >= s.planchas_originales
    }));

    res.json({
      status: 'ok',
      total_tramos: tramos.length,
      total_metros: totalMetros,
      total_kg: totalKg,
      trim_global_pct: trimGlobalPct,
      tramos,
      resumen_pedidos: resumenPedidos
    });
  } catch (error) {
    res.status(500).json({ error: 'Error armando plan completo: ' + error.message });
  }
});

// =========================================================================
// 6. APROBAR TIRADA
// =========================================================================
router.post('/aprobar-tirada', async (req, res) => {
  const {
    clave_material, papel_utilizado, es_alternativa_manual = false, motivo_alternativa = '',
    ancho_bobina_mm, ancho_utilizado_mm, trim_mm, trim_porcentaje,
    metros_lineales, consumo_estimado_kg = 0, pistas = [],
    portabobinas_asignados = null, habilitar_en_conversion = true
  } = req.body;

  if (!Array.isArray(pistas) || pistas.length === 0) {
    return res.status(400).json({ error: 'La tirada debe incluir al menos una pista.' });
  }

  try {
    const codigoTirada = `CORR-${Date.now().toString().slice(-6)}`;
    const ins = await db.query(
      `INSERT INTO public.corrugadora_programas (
         codigo_tirada, clave_material, papel_utilizado, es_alternativa_manual, motivo_alternativa,
         ancho_bobina_mm, ancho_utilizado_mm, trim_mm, trim_porcentaje, metros_lineales,
         consumo_estimado_kg, pistas_detalle, portabobinas_asignados, estado
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,'Programada')
       RETURNING *`,
      [
        codigoTirada, normalizarClave(clave_material), papel_utilizado || 'Papel Estándar',
        Boolean(es_alternativa_manual), motivo_alternativa || '',
        Number(ancho_bobina_mm) || 0, Number(ancho_utilizado_mm) || 0,
        Number(trim_mm) || 0, Number(trim_porcentaje) || 0,
        Number(metros_lineales) || 0, Number(consumo_estimado_kg) || 0,
        JSON.stringify(pistas),
        portabobinas_asignados ? JSON.stringify(portabobinas_asignados) : null
      ]
    );

    // 🔄 Descontar planchas programadas de la cola de pendientes de Corrugadora
    for (const pista of pistas) {
      const numOrd = parseInt(pista.numero_orden, 10);
      const plTirada = Math.max(0, Math.round(Number(pista.planchas_tirada) || 0));
      if (!numOrd || plTirada <= 0) continue;

      await db.query(
        `UPDATE public.corrugadora_pendientes
         SET planchas_necesarias = CASE WHEN COALESCE(planchas_necesarias, 0) < pendiente THEN pendiente ELSE planchas_necesarias END,
             pendiente = GREATEST(0, pendiente - $1),
             actualizado_en = NOW()
         WHERE numero_orden = $2`,
        [plTirada, numOrd]
      ).catch(() => {});
    }

    if (habilitar_en_conversion) {
      for (const pista of pistas) {
        const numOrd = parseInt(pista.numero_orden, 10);
        if (!numOrd) continue;
        await db.query(
          `UPDATE ordenes_produccion
           SET estado = CASE WHEN TRIM(LOWER(COALESCE(estado, ''))) = 'pendiente' THEN 'Habilitada' ELSE estado END
           WHERE numero_orden = $1`,
          [numOrd]
        ).catch(() => {});
      }
    }

    // 🧠 Auto-aprendizaje continuo: guardar combinación aprobada desde NEXO en la memoria del Cerebro IA
    try {
      const firmaAprobada = armarFirmaMedidas(pistas);
      const salTotAprob = (Array.isArray(pistas) ? pistas : []).reduce((acc, p) => acc + (Number(p.salidas) || 0), 0);
      if (firmaAprobada && Number(ancho_bobina_mm) >= 1000 && clave_material) {
        await db.query(
          `INSERT INTO public.corrugadora_conocimiento_firmas (
             bobina_mm, clave_material, firma_medidas, veces_usada,
             metros_totales, trim_promedio_pct, salidas_totales, usa_reproceso_x2, origen, actualizado_en
           ) VALUES ($1, $2, $3, 1, $4, $5, $6, $7, 'NEXO', NOW())
           ON CONFLICT (bobina_mm, clave_material, firma_medidas) DO UPDATE SET
             veces_usada = public.corrugadora_conocimiento_firmas.veces_usada + 1,
             metros_totales = public.corrugadora_conocimiento_firmas.metros_totales + EXCLUDED.metros_totales,
             trim_promedio_pct = ROUND(((public.corrugadora_conocimiento_firmas.trim_promedio_pct + EXCLUDED.trim_promedio_pct) / 2.0)::numeric, 2),
             usa_reproceso_x2 = public.corrugadora_conocimiento_firmas.usa_reproceso_x2 OR EXCLUDED.usa_reproceso_x2,
             actualizado_en = NOW()`,
          [
            Math.round(Number(ancho_bobina_mm)),
            normalizarClave(clave_material),
            firmaAprobada,
            Number(metros_lineales) || 0,
            Number(trim_porcentaje) || 0,
            salTotAprob || 1,
            salTotAprob >= 6 || Boolean((pistas || []).some(p => p.reproceso_x2))
          ]
        );
      }
    } catch (errIA) {
      console.warn('⚠️ Auto-aprendizaje NEXO omitido:', errIA.message);
    }

    res.json({
      status: 'ok',
      mensaje: `Tirada ${codigoTirada} aprobada (${metros_lineales} mts · ~${consumo_estimado_kg} kg · Trim ${trim_porcentaje}%).`,
      programa: ins.rows[0]
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al registrar tirada: ' + error.message });
  }
});

// =========================================================================
// 7. 🏭 COLA EN VIVO PARA CABINA DEL MAQUINISTA + SECUENCIADOR
// =========================================================================

// Obtener cola activa (En Proceso + Programadas) con receta de portabobinas
router.get('/cola-maquinista', async (req, res) => {
  try {
    const [resCola, resClaves] = await Promise.all([
      db.query(`
        SELECT * FROM public.corrugadora_programas
        WHERE estado IN ('En Proceso', 'Programada')
        ORDER BY
          CASE WHEN estado = 'En Proceso' THEN 0 ELSE 1 END,
          prioridad_secuencia ASC,
          id ASC
      `),
      db.query('SELECT * FROM public.corrugadora_claves_material')
    ]);

    const { trazMap, ordCodMap } = await cargarMapaTrazados();

    const clavesMap = new Map();
    resClaves.rows.forEach(c => clavesMap.set(normalizarClave(c.clave), c));

    const colaEnriquecida = resCola.rows.map((prog, idx) => {
      const claveNorm = normalizarClave(prog.clave_material);
      const recetaBase = buscarRecetaPorClave(clavesMap, claveNorm);
      return {
        ...prog,
        pistas_detalle: (Array.isArray(prog.pistas_detalle) ? prog.pistas_detalle : []).map(p => ({
          ...p,
          trazados: p.trazados !== undefined && p.trazados !== ''
            ? p.trazados
            : resolverTrazado(trazMap, ordCodMap, p.codigo_producto, p.numero_orden)
        })),
        orden_cola: idx + 1,
        es_rh: /\bRH\b/.test(claveNorm),
        es_blanco: claveNorm.includes('BLANCO'),
        receta: recetaBase
      };
    });

    res.json({ cola: colaEnriquecida });
  } catch (error) {
    res.status(500).json({ error: 'Error cargando cola de corrugadora: ' + error.message });
  }
});

// Reordenar secuencia de fabricación (recibe array ordenado de IDs)
router.put('/programas/reordenar', async (req, res) => {
  const { ordenIds = [] } = req.body;
  if (!Array.isArray(ordenIds) || ordenIds.length === 0) {
    return res.status(400).json({ error: 'Enviá una lista válida de IDs.' });
  }
  try {
    for (let i = 0; i < ordenIds.length; i++) {
      await db.query(
        'UPDATE public.corrugadora_programas SET prioridad_secuencia = $1 WHERE id = $2',
        [i + 1, Number(ordenIds[i])]
      );
    }
    res.json({ status: 'ok', mensaje: 'Orden de fabricación actualizado.' });
  } catch (error) {
    res.status(500).json({ error: 'Error reordenando cola: ' + error.message });
  }
});

// Editar combinación de una tirada ya programada (sin perder su puesto)
router.put('/programas/:id', async (req, res) => {
  const {
    clave_material, papel_utilizado, es_alternativa_manual = false, motivo_alternativa = '',
    ancho_bobina_mm, ancho_utilizado_mm, trim_mm, trim_porcentaje,
    metros_lineales, consumo_estimado_kg = 0, pistas = [], portabobinas_asignados = null
  } = req.body;
  try {
    const upd = await db.query(
      `UPDATE public.corrugadora_programas
       SET clave_material = $1, papel_utilizado = $2, es_alternativa_manual = $3,
           motivo_alternativa = $4, ancho_bobina_mm = $5, ancho_utilizado_mm = $6,
           trim_mm = $7, trim_porcentaje = $8, metros_lineales = $9,
           consumo_estimado_kg = $10, pistas_detalle = $11::jsonb,
           portabobinas_asignados = $12::jsonb
       WHERE id = $13 AND estado = 'Programada'
       RETURNING *`,
      [
        normalizarClave(clave_material), papel_utilizado || 'Papel Estándar',
        Boolean(es_alternativa_manual), motivo_alternativa || '',
        Number(ancho_bobina_mm) || 0, Number(ancho_utilizado_mm) || 0,
        Number(trim_mm) || 0, Number(trim_porcentaje) || 0,
        Number(metros_lineales) || 0, Number(consumo_estimado_kg) || 0,
        JSON.stringify(pistas),
        portabobinas_asignados ? JSON.stringify(portabobinas_asignados) : null,
        Number(req.params.id)
      ]
    );
    if (upd.rows.length === 0) {
      return res.status(404).json({ error: 'No se encontró la tirada en estado Programada.' });
    }
    res.json({ status: 'ok', mensaje: `Combinación de ${upd.rows[0].codigo_tirada} actualizada.`, programa: upd.rows[0] });
  } catch (error) {
    res.status(500).json({ error: 'Error actualizando combinación: ' + error.message });
  }
});

// Cambiar estado desde Cabina del Maquinista (Iniciar / Finalizar + Descuento Automático Exacto por Código + Ancho)
router.put('/programas/:id/estado', async (req, res) => {
  const { estado, metros_reales } = req.body;
  const progId = Number(req.params.id);

  try {
    if (estado === 'En Proceso') {
      await db.query(
        `UPDATE public.corrugadora_programas
         SET estado = 'En Proceso', fecha_inicio = COALESCE(fecha_inicio, NOW())
         WHERE id = $1`,
        [progId]
      );
      return res.json({ status: 'ok' });
    }

    if (estado === 'Finalizada') {
      // Solo procesa si NO estaba Finalizada (evita doble descuento por doble clic o reintento)
      const prevRes = await db.query(
        'SELECT * FROM public.corrugadora_programas WHERE id = $1',
        [progId]
      );
      if (prevRes.rows.length === 0) {
        return res.status(404).json({ error: 'Tirada no encontrada.' });
      }
      const progPrev = prevRes.rows[0];
      if (progPrev.estado === 'Finalizada') {
        return res.json({ status: 'ok', mensaje: 'La tirada ya estaba finalizada (stock ya descontado).' });
      }

      const mtsReales = Number(metros_reales) > 0
        ? Number(metros_reales)
        : (Number(progPrev.metros_lineales) || 0);

      const updProg = await db.query(
        `UPDATE public.corrugadora_programas
         SET estado = 'Finalizada', metros_reales = $1, fecha_fin = NOW()
         WHERE id = $2 AND estado <> 'Finalizada'
         RETURNING *`,
        [mtsReales, progId]
      );

      const prog = updProg.rows[0];
      const consumosRegistrados = [];

      if (prog && prog.portabobinas_asignados && mtsReales > 0) {
        const anchoBobina = Number(prog.ancho_bobina_mm) || 0;
        const anchoM = anchoBobina / 1000;
        const asignados = prog.portabobinas_asignados;

        // Determinar tipo de onda real (desde clave configurada, portabobinas asignados o nombre de clave)
        const claveNorm = normalizarClave(prog.clave_material);
        const claveBase = claveNorm.split(/\s+/)[0];
        const resClave = await db.query(
          'SELECT onda, es_doble_onda FROM public.corrugadora_claves_material WHERE clave = $1 OR clave = $2 LIMIT 1',
          [claveNorm, claveBase]
        );
        const tieneDobleEnPuestos = Boolean(asignados.entretapa?.codigo || asignados.onda_2?.codigo);
        let ondaProg = resClave.rows[0]?.onda ||
          (tieneDobleEnPuestos || claveBase.includes('Z') ? 'CB' : claveBase.includes('E') ? 'E' : claveBase.includes('B') ? 'B' : 'C');
        if (tieneDobleEnPuestos && ondaProg !== 'CB' && ondaProg !== 'CE') {
          ondaProg = 'CB';
        }

        for (const [puesto, infoPapel] of Object.entries(asignados)) {
          if (!infoPapel || !infoPapel.codigo) continue;
          const codPapel = String(infoPapel.codigo).trim().toUpperCase();
          const esOnda = puesto === 'onda_1' || puesto === 'onda_2' || puesto === 'onda_refuerzo';
          const factorOnda = esOnda ? obtenerFactorOnda(ondaProg, puesto) : 1;
          const gramaje = Number(infoPapel.gramaje) || 125;
          const kgConsumidos = Number((anchoM * mtsReales * (gramaje / 1000) * factorOnda).toFixed(2));

          if (kgConsumidos <= 0) continue;

          // 1. Buscar estrictamente el formato exacto de la corrida (codigo + anchoBobina)
          const resPap = await db.query(
            `SELECT ctid, codigo, nombre, stock_kg, ancho_mm
             FROM public.corrugadora_stock_papeles
             WHERE codigo = $1 AND COALESCE(ancho_mm, 0) = $2
             LIMIT 1`,
            [codPapel, anchoBobina]
          );

          if (resPap.rows.length > 0) {
            const filaPap = resPap.rows[0];
            const stockAnt = Number(filaPap.stock_kg) || 0;
            const stockNuevo = Number((stockAnt - kgConsumidos).toFixed(2));

            await db.query(
              'UPDATE public.corrugadora_stock_papeles SET stock_kg = $1, actualizado_en = NOW() WHERE ctid = $2',
              [stockNuevo, filaPap.ctid]
            );

            await db.query(
              `INSERT INTO public.corrugadora_movimientos_papel
                 (codigo_papel, nombre_papel, ancho_mm, tipo_movimiento, cantidad_kg, stock_anterior_kg, stock_nuevo_kg, codigo_tirada, observacion)
               VALUES ($1, $2, $3, 'CONSUMO_CORRUGADORA', $4, $5, $6, $7, $8)`,
              [
                codPapel,
                filaPap.nombre || infoPapel.nombre || '',
                anchoBobina,
                -kgConsumidos,
                stockAnt,
                stockNuevo,
                prog.codigo_tirada,
                `Consumo real (${puesto.toUpperCase()} · Onda ${ondaProg}${factorOnda > 1 ? ` ×${factorOnda}` : ''} · ${mtsReales} mts · Bobina ${anchoBobina}mm)${stockNuevo < 0 ? ' [SALDO NEGATIVO TEMPORAL]' : ''}`
              ]
            );

            consumosRegistrados.push({ puesto, codigo: codPapel, ancho_mm: anchoBobina, kg: kgConsumidos, stock_nuevo: stockNuevo });
          } else {
            // 2. Si ese ancho no estaba cargado aún, registra el saldo negativo en (codPapel, anchoBobina) sin tocar otros anchos
            const stockNuevo = Number((-kgConsumidos).toFixed(2));
            await db.query(
              `INSERT INTO public.corrugadora_stock_papeles
                 (codigo, nombre, tipo_papel, gramaje, stock_kg, ancho_mm, cantidad_bobinas, actualizado_en)
               VALUES ($1, $2, 'EN TRANSITO', $3, $4, $5, 0, NOW())
               ON CONFLICT (codigo, ancho_mm) DO UPDATE SET
                 stock_kg = public.corrugadora_stock_papeles.stock_kg - $6,
                 actualizado_en = NOW()`,
              [codPapel, infoPapel.nombre || `${codPapel} (En tránsito)`, gramaje, stockNuevo, anchoBobina, kgConsumidos]
            );

            await db.query(
              `INSERT INTO public.corrugadora_movimientos_papel
                 (codigo_papel, nombre_papel, ancho_mm, tipo_movimiento, cantidad_kg, stock_anterior_kg, stock_nuevo_kg, codigo_tirada, observacion)
               VALUES ($1, $2, $3, 'CONSUMO_CORRUGADORA', $4, 0, $5, $6, $7)`,
              [
                codPapel,
                infoPapel.nombre || '',
                anchoBobina,
                -kgConsumidos,
                stockNuevo,
                prog.codigo_tirada,
                `Consumo en tránsito (${puesto.toUpperCase()} · Onda ${ondaProg}${factorOnda > 1 ? ` ×${factorOnda}` : ''} · ${mtsReales} mts · Bobina ${anchoBobina}mm) [PENDIENTE DE CARGA]`
              ]
            );

            consumosRegistrados.push({ puesto, codigo: codPapel, ancho_mm: anchoBobina, kg: kgConsumidos, stock_nuevo: stockNuevo });
          }
        }
      }

      const totalKgDescontados = Math.round(consumosRegistrados.reduce((s, c) => s + c.kg, 0));
      return res.json({
        status: 'ok',
        mensaje: `Tirada ${prog.codigo_tirada} finalizada (${mtsReales} mts · ${totalKgDescontados.toLocaleString('es-AR')} kg descontados de stock).`,
        consumos_registrados: consumosRegistrados
      });
    }

    await db.query(
      'UPDATE public.corrugadora_programas SET estado = $1 WHERE id = $2',
      [estado, progId]
    );
    res.json({ status: 'ok' });
  } catch (error) {
    res.status(500).json({ error: 'Error actualizando estado: ' + error.message });
  }
});

// Quitar tirada programada de la cola y devolver las planchas al saldo pendiente
router.delete('/programas/:id', async (req, res) => {
  try {
    const resProg = await db.query(
      "SELECT pistas_detalle FROM public.corrugadora_programas WHERE id = $1 AND estado = 'Programada'",
      [Number(req.params.id)]
    );

    if (resProg.rows.length > 0) {
      const pistas = Array.isArray(resProg.rows[0].pistas_detalle) ? resProg.rows[0].pistas_detalle : [];
      for (const pista of pistas) {
        const numOrd = parseInt(pista.numero_orden, 10);
        const plTirada = Math.max(0, Math.round(Number(pista.planchas_tirada) || 0));
        if (!numOrd || plTirada <= 0) continue;

        await db.query(
          `UPDATE public.corrugadora_pendientes
           SET pendiente = LEAST(COALESCE(NULLIF(planchas_necesarias, 0), pendiente + $1), pendiente + $1),
               actualizado_en = NOW()
           WHERE numero_orden = $2`,
          [plTirada, numOrd]
        ).catch(() => {});
      }

      await db.query(
        "DELETE FROM public.corrugadora_programas WHERE id = $1 AND estado = 'Programada'",
        [Number(req.params.id)]
      );
    }

    res.json({ status: 'ok' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =========================================================================
// 8. 🧻 STOCK FÍSICO DE BOBINAS Y MOVIMIENTOS EN VIVO
// =========================================================================

router.get('/stock-papeles', async (req, res) => {
  try {
    const [resPapeles, resMovs, resHoy] = await Promise.all([
      db.query('SELECT * FROM public.corrugadora_stock_papeles ORDER BY tipo_papel ASC, gramaje ASC, codigo ASC, ancho_mm ASC'),
      db.query('SELECT * FROM public.corrugadora_movimientos_papel ORDER BY fecha DESC LIMIT 80'),
      db.query(`
        SELECT COALESCE(SUM(ABS(cantidad_kg)), 0) AS kg_hoy
        FROM public.corrugadora_movimientos_papel
        WHERE tipo_movimiento = 'CONSUMO_CORRUGADORA'
          AND (fecha AT TIME ZONE 'America/Argentina/Buenos_Aires')::date =
              (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
      `)
    ]);

    const papeles = resPapeles.rows;
    const totalKg = papeles.reduce((acc, p) => acc + (Number(p.stock_kg) || 0), 0);
    const disponibles = papeles.filter(p => Number(p.stock_kg) > 0).length;
    const criticos = papeles.filter(p => Number(p.stock_kg) > 0 && Number(p.punto_pedido_kg) > 0 && Number(p.stock_kg) <= Number(p.punto_pedido_kg)).length;
    const sinStock = papeles.filter(p => Number(p.stock_kg) <= 0).length;

    res.json({
      papeles,
      movimientos: resMovs.rows,
      kpis: {
        total_kg: Math.round(totalKg),
        disponibles,
        criticos,
        sin_stock: sinStock,
        consumido_hoy_kg: Math.round(Number(resHoy.rows[0]?.kg_hoy) || 0)
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Error cargando stock de papeles: ' + error.message });
  }
});

router.post('/stock-papeles/movimiento', async (req, res) => {
  const { codigo_papel, ancho_mm = null, tipo_movimiento, cantidad_kg, observacion = '' } = req.body;
  const cant = Number(cantidad_kg);
  const anchoNum = ancho_mm !== null && ancho_mm !== undefined ? Number(ancho_mm) : null;

  if (!codigo_papel || isNaN(cant) || cant < 0) {
    return res.status(400).json({ error: 'Datos de movimiento inválidos.' });
  }

  try {
    const resPap = anchoNum !== null
      ? await db.query(
          'SELECT ctid, codigo, nombre, stock_kg, ancho_mm FROM public.corrugadora_stock_papeles WHERE codigo = $1 AND COALESCE(ancho_mm, 0) = $2 LIMIT 1',
          [codigo_papel, anchoNum]
        )
      : await db.query(
          'SELECT ctid, codigo, nombre, stock_kg, ancho_mm FROM public.corrugadora_stock_papeles WHERE codigo = $1 ORDER BY stock_kg DESC LIMIT 1',
          [codigo_papel]
        );

    if (resPap.rows.length === 0) {
      return res.status(404).json({ error: 'Papel / formato no encontrado.' });
    }

    const fila = resPap.rows[0];
    const stockAnt = Number(fila.stock_kg) || 0;
    let stockNuevo = stockAnt;
    let delta = cant;

    if (tipo_movimiento === 'INGRESO') {
      stockNuevo = Number((stockAnt + cant).toFixed(2));
      delta = cant;
    } else if (tipo_movimiento === 'EGRESO') {
      stockNuevo = Math.max(0, Number((stockAnt - cant).toFixed(2)));
      delta = -cant;
    } else if (tipo_movimiento === 'AJUSTE') {
      stockNuevo = Number(cant.toFixed(2));
      delta = Number((stockNuevo - stockAnt).toFixed(2));
    }

    await db.query(
      'UPDATE public.corrugadora_stock_papeles SET stock_kg = $1, actualizado_en = NOW() WHERE ctid = $2',
      [stockNuevo, fila.ctid]
    );

    await db.query(
      `INSERT INTO public.corrugadora_movimientos_papel
         (codigo_papel, nombre_papel, ancho_mm, tipo_movimiento, cantidad_kg, stock_anterior_kg, stock_nuevo_kg, observacion)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        codigo_papel,
        fila.nombre || '',
        Number(fila.ancho_mm) || 0,
        tipo_movimiento,
        delta,
        stockAnt,
        stockNuevo,
        `${observacion || 'Movimiento manual'}${fila.ancho_mm ? ` [Bobina ${fila.ancho_mm}mm]` : ''}`
      ]
    );

    res.json({
      status: 'ok',
      mensaje: `Stock de ${codigo_papel}${fila.ancho_mm ? ` [${fila.ancho_mm}mm]` : ''} actualizado: ${stockAnt} kg → ${stockNuevo} kg.`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error registrando movimiento: ' + error.message });
  }
});

// Habilitar un papel oficial del Catálogo en tránsito (stock 0 kg) para un ancho específico sin pisar stock existente
router.post('/stock-papeles/transito', async (req, res) => {
  const { codigo, nombre = '', gramaje = 125, tipo_papel = 'EN TRANSITO', ancho_mm = 0 } = req.body;
  const codClean = String(codigo || '').trim().toUpperCase();
  const anchoNum = Math.round(Number(ancho_mm) || 0);

  if (!codClean) {
    return res.status(400).json({ error: 'Código de papel inválido.' });
  }

  try {
    await db.query(
      `INSERT INTO public.corrugadora_stock_papeles
         (codigo, nombre, tipo_papel, gramaje, stock_kg, ancho_mm, cantidad_bobinas, actualizado_en)
       VALUES ($1, $2, $3, $4, 0, $5, 0, NOW())
       ON CONFLICT (codigo, ancho_mm) DO UPDATE SET
         nombre = COALESCE(NULLIF(EXCLUDED.nombre, ''), public.corrugadora_stock_papeles.nombre),
         gramaje = CASE WHEN EXCLUDED.gramaje > 0 THEN EXCLUDED.gramaje ELSE public.corrugadora_stock_papeles.gramaje END,
         actualizado_en = NOW()`,
      [codClean, String(nombre || codClean).trim(), String(tipo_papel || 'EN TRANSITO').trim(), Number(gramaje) || 125, anchoNum]
    );

    res.json({ status: 'ok', mensaje: `${codClean} habilitado en tránsito para ${anchoNum} mm.` });
  } catch (error) {
    res.status(500).json({ error: 'Error habilitando papel en tránsito: ' + error.message });
  }
});

// =========================================================================
// 9. ✅ DAR POR CUMPLIDO / CERRAR SALDO PENDIENTE MANUALMENTE
// =========================================================================
router.put('/pendientes/:numero_orden/cerrar', async (req, res) => {
  const numOrden = parseInt(req.params.numero_orden, 10);
  if (!numOrden) {
    return res.status(400).json({ error: 'Número de orden inválido.' });
  }
  try {
    const upd = await db.query(
      `UPDATE public.corrugadora_pendientes
       SET pendiente = 0, actualizado_en = NOW()
       WHERE numero_orden = $1
       RETURNING numero_orden`,
      [numOrden]
    );
    if (upd.rows.length === 0) {
      return res.status(404).json({ error: 'Orden pendiente no encontrada.' });
    }
    res.json({ status: 'ok', mensaje: `Orden #${numOrden} dada por cumplida y retirada de pendientes.` });
  } catch (error) {
    res.status(500).json({ error: 'Error cerrando orden pendiente: ' + error.message });
  }
});

// =========================================================================
// 10. 🎓 ENTRENAMIENTO IA: INGESTA DE HISTÓRICO PROCUSTO Y MINERÍA DE PATRONES
// =========================================================================

// A) Recibe un lote de filas de Procusto (idempotente, suma salidas si un pedido se repite en el mismo tramo)
router.post('/entrenamiento/importar-procusto', async (req, res) => {
  const { filas = [] } = req.body;
  if (!Array.isArray(filas) || filas.length === 0) {
    return res.status(400).json({ error: 'No se recibieron filas válidas.' });
  }

  try {
    // Agrupar dentro del lote por (progr_num, grupo, tramo, pedido) para evitar conflicto SQL si el mismo pedido sale en 2 pistas
    const agrupadas = new Map();
    for (const f of filas) {
      const progr = parseInt(f.progr_num, 10);
      const grupo = parseInt(f.grupo, 10) || 1;
      const tramo = parseInt(f.tramo, 10);
      const pedido = parseInt(f.pedido, 10);
      const bobina = Math.round(Number(f.bobina_mm) || 0);
      const ancho = Number(f.ancho_mm) || 0;
      const largo = Number(f.largo_mm) || 0;
      const salidas = Number(f.salidas) || 0;
      if (!progr || progr <= 0 || !tramo || !pedido || bobina < 1000 || ancho <= 0 || salidas <= 0) continue;

      const key = `${progr}|${grupo}|${tramo}|${pedido}`;
      if (agrupadas.has(key)) {
        const prev = agrupadas.get(key);
        prev.salidas = Number((prev.salidas + salidas).toFixed(2));
        prev.programado += Number(f.programado) || 0;
        prev.fabricado += Number(f.fabricado) || 0;
      } else {
        agrupadas.set(key, {
          progr_num: progr,
          grupo,
          tramo,
          metros: Number(f.metros) || 0,
          clave_material: normalizarClave(f.clave_material),
          bobina_mm: bobina,
          pedido,
          cliente: String(f.cliente || '').slice(0, 200),
          producto: String(f.producto || '').slice(0, 250),
          trazados: String(f.trazados || '').slice(0, 120),
          salidas,
          largo_mm: largo,
          ancho_mm: ancho,
          programado: Number(f.programado) || 0,
          fabricado: Number(f.fabricado) || 0
        });
      }
    }

    const lista = Array.from(agrupadas.values());
    if (lista.length === 0) {
      return res.json({ status: 'ok', procesadas: 0 });
    }

    // Insert masivo parametrizado (veloz en Railway)
    const values = [];
    const placeholders = lista.map((r, idx) => {
      const base = idx * 15;
      values.push(
        r.progr_num, r.grupo, r.tramo, r.metros, r.clave_material, r.bobina_mm,
        r.pedido, r.cliente, r.producto, r.trazados, r.salidas, r.largo_mm,
        r.ancho_mm, r.programado, r.fabricado
      );
      return `($${base+1},$${base+2},$${base+3},$${base+4},$${base+5},$${base+6},$${base+7},$${base+8},$${base+9},$${base+10},$${base+11},$${base+12},$${base+13},$${base+14},$${base+15}, NOW())`;
    });

    await db.query(
      `INSERT INTO public.corrugadora_historial_procusto (
         progr_num, grupo, tramo, metros, clave_material, bobina_mm,
         pedido, cliente, producto, trazados, salidas, largo_mm,
         ancho_mm, programado, fabricado, actualizado_en
       ) VALUES ${placeholders.join(',')}
       ON CONFLICT (progr_num, grupo, tramo, pedido) DO UPDATE SET
         metros = EXCLUDED.metros,
         clave_material = EXCLUDED.clave_material,
         bobina_mm = EXCLUDED.bobina_mm,
         salidas = EXCLUDED.salidas,
         largo_mm = EXCLUDED.largo_mm,
         ancho_mm = EXCLUDED.ancho_mm,
         programado = EXCLUDED.programado,
         fabricado = EXCLUDED.fabricado,
         actualizado_en = NOW()`,
      values
    );

    res.json({ status: 'ok', procesadas: lista.length });
  } catch (error) {
    res.status(500).json({ error: 'Error importando histórico de Procusto: ' + error.message });
  }
});

// B) Minar patrones desde el historial completo y actualizar las tablas de conocimiento IA
router.post('/entrenamiento/recalcular', async (req, res) => {
  try {
    // 1. Recalcular firmas de cuchillas ganadoras
    await db.query("DELETE FROM public.corrugadora_conocimiento_firmas WHERE origen = 'PROCUSTO'");
    await db.query(`
      WITH tramos_agg AS (
        SELECT
          progr_num, grupo, tramo,
          MAX(clave_material) AS clave_material,
          MAX(bobina_mm) AS bobina_mm,
          MAX(metros) AS metros,
          ROUND(SUM(salidas))::int AS salidas_totales,
          MAX(bobina_mm) - SUM(ancho_mm * salidas) AS trim_mm,
          ROUND(((MAX(bobina_mm) - SUM(ancho_mm * salidas)) / NULLIF(MAX(bobina_mm), 0) * 100)::numeric, 2) AS trim_pct,
          STRING_AGG(
            ROUND(ancho_mm)::text || 'x' || ROUND(salidas)::text,
            '+' ORDER BY ROUND(ancho_mm) ASC, ROUND(salidas) ASC
          ) AS firma_medidas
        FROM public.corrugadora_historial_procusto
        WHERE progr_num > 0 AND bobina_mm >= 1000
        GROUP BY progr_num, grupo, tramo
        HAVING (MAX(bobina_mm) - SUM(ancho_mm * salidas)) >= 0
           AND ROUND(SUM(salidas)) BETWEEN 1 AND 7
      )
      INSERT INTO public.corrugadora_conocimiento_firmas (
        bobina_mm, clave_material, firma_medidas, veces_usada,
        metros_totales, trim_promedio_pct, salidas_totales, usa_reproceso_x2, origen, actualizado_en
      )
      SELECT
        bobina_mm,
        clave_material,
        firma_medidas,
        COUNT(*)::int AS veces_usada,
        ROUND(SUM(metros)::numeric, 2) AS metros_totales,
        ROUND(AVG(trim_pct)::numeric, 2) AS trim_promedio_pct,
        MAX(salidas_totales)::int AS salidas_totales,
        BOOL_OR(salidas_totales >= 6) AS usa_reproceso_x2,
        'PROCUSTO',
        NOW()
      FROM tramos_agg
      GROUP BY bobina_mm, clave_material, firma_medidas
      ON CONFLICT (bobina_mm, clave_material, firma_medidas) DO UPDATE SET
        veces_usada = EXCLUDED.veces_usada,
        metros_totales = EXCLUDED.metros_totales,
        trim_promedio_pct = EXCLUDED.trim_promedio_pct,
        salidas_totales = EXCLUDED.salidas_totales,
        usa_reproceso_x2 = EXCLUDED.usa_reproceso_x2,
        actualizado_en = NOW()
    `);

    // 2. Recalcular perfiles estadísticos por clave
    await db.query('TRUNCATE TABLE public.corrugadora_conocimiento_claves');
    await db.query(`
      WITH tramos_agg AS (
        SELECT
          progr_num, grupo, tramo,
          MAX(clave_material) AS clave_material,
          MAX(bobina_mm) AS bobina_mm,
          MAX(metros) AS metros,
          ROUND(SUM(salidas))::int AS salidas_totales,
          MAX(bobina_mm) - SUM(ancho_mm * salidas) AS trim_mm,
          ((MAX(bobina_mm) - SUM(ancho_mm * salidas)) / NULLIF(MAX(bobina_mm), 0) * 100.0) AS trim_pct,
          (MAX(bobina_mm) / 1000.0) * MAX(metros) AS m2_bruto,
          ((MAX(bobina_mm) - SUM(ancho_mm * salidas)) / 1000.0) * MAX(metros) AS m2_refile
        FROM public.corrugadora_historial_procusto
        WHERE progr_num > 0 AND bobina_mm >= 1000
        GROUP BY progr_num, grupo, tramo
        HAVING (MAX(bobina_mm) - SUM(ancho_mm * salidas)) >= 0
      )
      INSERT INTO public.corrugadora_conocimiento_claves (
        clave_material, tramos_analizados, metros_totales, bobina_dominante_mm,
        trim_global_pct, trim_p90_pct, permite_trim_cero, tramos_reproceso_6_7, actualizado_en
      )
      SELECT
        clave_material,
        COUNT(*)::int,
        ROUND(SUM(metros)::numeric, 2),
        MODE() WITHIN GROUP (ORDER BY bobina_mm)::int,
        ROUND((SUM(m2_refile) / NULLIF(SUM(m2_bruto), 0) * 100)::numeric, 2),
        ROUND((PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY trim_pct))::numeric, 2),
        BOOL_OR(trim_mm = 0 OR clave_material LIKE 'TSF%'),
        SUM(CASE WHEN salidas_totales >= 6 THEN 1 ELSE 0 END)::int,
        NOW()
      FROM tramos_agg
      GROUP BY clave_material
    `);

    const [cFirmas, cClaves] = await Promise.all([
      db.query('SELECT COUNT(*)::int AS total FROM public.corrugadora_conocimiento_firmas'),
      db.query('SELECT COUNT(*)::int AS total FROM public.corrugadora_conocimiento_claves')
    ]);

    res.json({
      status: 'ok',
      firmas_aprendidas: cFirmas.rows[0]?.total || 0,
      claves_perfiladas: cClaves.rows[0]?.total || 0,
      mensaje: `Cerebro IA entrenado: ${cFirmas.rows[0]?.total || 0} combinaciones validadas y ${cClaves.rows[0]?.total || 0} claves calibradas.`
    });
  } catch (error) {
    res.status(500).json({ error: 'Error recalculando conocimiento IA: ' + error.message });
  }
});

// C) Resumen del Cerebro IA para mostrar en el tablero del Programador
router.get('/entrenamiento/resumen', async (req, res) => {
  try {
    const [resStats, resTopClaves, resTopFirmas] = await Promise.all([
      db.query(`
        WITH tramos_agg AS (
          SELECT
            progr_num, grupo, tramo,
            MAX(bobina_mm) AS bobina_mm,
            MAX(metros) AS metros,
            MAX(bobina_mm) - SUM(ancho_mm * salidas) AS trim_mm
          FROM public.corrugadora_historial_procusto
          WHERE progr_num > 0 AND bobina_mm >= 1000
          GROUP BY progr_num, grupo, tramo
          HAVING (MAX(bobina_mm) - SUM(ancho_mm * salidas)) >= 0
        )
        SELECT
          COUNT(DISTINCT progr_num)::int AS programas,
          COUNT(*)::int AS tramos,
          COALESCE(ROUND(SUM(metros)::numeric, 0), 0) AS metros_totales,
          COALESCE(ROUND((SUM((trim_mm / 1000.0) * metros) / NULLIF(SUM((bobina_mm / 1000.0) * metros), 0) * 100)::numeric, 2), 0) AS trim_global_pct
        FROM tramos_agg
      `),
      db.query('SELECT * FROM public.corrugadora_conocimiento_claves ORDER BY metros_totales DESC LIMIT 15'),
      db.query('SELECT * FROM public.corrugadora_conocimiento_firmas ORDER BY veces_usada DESC, metros_totales DESC LIMIT 20')
    ]);

    res.json({
      kpis: resStats.rows[0] || { programas: 0, tramos: 0, metros_totales: 0, trim_global_pct: 0 },
      claves_aprendidas: resTopClaves.rows,
      top_firmas: resTopFirmas.rows
    });
  } catch (error) {
    res.status(500).json({ error: 'Error obteniendo resumen IA: ' + error.message });
  }
});

module.exports = router;