const prisma = require('../lib/prisma');

const MAX_MODEL_BYTES = 3 * 1024 * 1024;

const ASSET_SELECT = {
  id: true,
  name: true,
  kind: true,
  url: true,
  mimeType: true,
  size: true,
  createdAt: true,
  updatedAt: true,
};

function parseBase64(input) {
  if (typeof input !== 'string' || !input.trim()) {
    const error = new Error('Falta el archivo del modelo');
    error.status = 400;
    throw error;
  }

  let mimeType = 'model/gltf-binary';
  let raw = input;

  if (input.startsWith('data:')) {
    const match = input.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if (!match) {
      const error = new Error('El archivo no tiene un formato base64 válido');
      error.status = 400;
      throw error;
    }
    mimeType = match[1] || mimeType;
    raw = match[3];
  }

  const buffer = Buffer.from(raw, 'base64');
  if (!buffer.length) {
    const error = new Error('El archivo del modelo está vacío');
    error.status = 400;
    throw error;
  }
  if (buffer.length > MAX_MODEL_BYTES) {
    const error = new Error('El modelo supera el límite de 3 MB');
    error.status = 413;
    throw error;
  }

  return { buffer, mimeType };
}

const list = async (req, res) => {
  try {
    const assets = await prisma.asset.findMany({
      select: ASSET_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    res.json(assets);
  } catch (err) {
    res.status(500).json({ error: 'No se pudieron cargar los modelos', details: err.message });
  }
};

const getById = async (req, res) => {
  try {
    const asset = await prisma.asset.findUnique({
      where: { id: Number(req.params.id) },
      select: ASSET_SELECT,
    });
    if (!asset) return res.status(404).json({ error: 'Modelo no encontrado' });
    res.json(asset);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo cargar el modelo', details: err.message });
  }
};

const getModel = async (req, res) => {
  try {
    const asset = await prisma.asset.findUnique({
      where: { id: Number(req.params.id) },
      select: { data: true, url: true, mimeType: true, kind: true },
    });

    if (!asset) return res.status(404).json({ error: 'Modelo no encontrado' });

    if (asset.data && asset.data.length) {
      res.setHeader('Content-Type', asset.mimeType || 'model/gltf-binary');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(Buffer.from(asset.data));
    }

    if (asset.url && /^https?:\/\//i.test(asset.url)) {
      return res.redirect(asset.url);
    }

    if (asset.url && asset.url.startsWith('data:')) {
      const { buffer, mimeType } = parseBase64(asset.url);
      res.setHeader('Content-Type', mimeType);
      return res.send(buffer);
    }

    return res.status(404).json({ error: 'El modelo no tiene archivo asociado' });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo descargar el modelo', details: err.message });
  }
};

const create = async (req, res) => {
  const { name, kind, data, url, mimeType } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Falta el nombre del modelo' });
  }

  try {
    let buffer = null;
    let detectedMime = mimeType || null;

    if (data) {
      const parsed = parseBase64(data);
      buffer = parsed.buffer;
      detectedMime = mimeType || parsed.mimeType;
    } else if (!url) {
      return res.status(400).json({ error: 'Sube un archivo GLB o indica una URL' });
    }

    const asset = await prisma.asset.create({
      data: {
        name: name.trim(),
        kind: kind || 'glb',
        url: url || '',
        data: buffer,
        mimeType: detectedMime,
        size: buffer ? buffer.length : null,
      },
      select: ASSET_SELECT,
    });

    if (!url) {
      const updated = await prisma.asset.update({
        where: { id: asset.id },
        data: { url: `/assets/${asset.id}/model` },
        select: ASSET_SELECT,
      });
      return res.status(201).json(updated);
    }

    res.status(201).json(asset);
  } catch (err) {
    res
      .status(err.status || 500)
      .json({ error: err.status ? err.message : 'No se pudo guardar el modelo', details: err.message });
  }
};

const remove = async (req, res) => {
  try {
    const asset = await prisma.asset.findUnique({ where: { id: Number(req.params.id) } });
    if (!asset) return res.status(404).json({ error: 'Modelo no encontrado' });

    await prisma.asset.delete({ where: { id: asset.id } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo eliminar el modelo', details: err.message });
  }
};

module.exports = { list, getById, getModel, create, remove };
