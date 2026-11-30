const prisma = require('../lib/prisma');

const FOOD_SELECT = {
  id: true,
  name: true,
  description: true,
  imageUrl: true,
  size: true,
  hungerRestore: true,
  assetId: true,
  asset: { select: { id: true, name: true, url: true, mimeType: true } },
  createdAt: true,
  updatedAt: true,
};

const HUNGER_BY_SIZE = { small: 15, medium: 30, large: 45 };

function normalizeSize(size, fallback = 'medium') {
  return Object.prototype.hasOwnProperty.call(HUNGER_BY_SIZE, size) ? size : fallback;
}

function validateAssetId(assetId) {
  const value = Number(assetId);
  return Number.isInteger(value) && value > 0 ? value : null;
}

const list = async (req, res) => {
  try {
    const foods = await prisma.food.findMany({ orderBy: { createdAt: 'desc' }, select: FOOD_SELECT });
    res.json(foods);
  } catch (err) {
    res.status(500).json({ error: 'No se pudieron cargar las comidas', details: err.message });
  }
};

const getById = async (req, res) => {
  try {
    const food = await prisma.food.findUnique({
      where: { id: Number(req.params.id) },
      select: FOOD_SELECT,
    });
    if (!food) return res.status(404).json({ error: 'Comida no encontrada' });
    res.json(food);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo cargar la comida', details: err.message });
  }
};

const create = async (req, res) => {
  const { name, description, imageUrl, size, assetId } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Falta el nombre de la comida' });
  }
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    return res.status(400).json({ error: 'Falta la imagen de la comida' });
  }
  const parsedAssetId = validateAssetId(assetId);
  if (!parsedAssetId) {
    return res.status(400).json({ error: 'Falta el modelo 3D de la comida' });
  }

  const finalSize = normalizeSize(size);

  try {
    const food = await prisma.food.create({
      data: {
        name: name.trim(),
        description: description ?? null,
        imageUrl: imageUrl.trim(),
        size: finalSize,
        hungerRestore: HUNGER_BY_SIZE[finalSize],
        assetId: parsedAssetId,
      },
      select: FOOD_SELECT,
    });
    res.status(201).json(food);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo crear la comida', details: err.message });
  }
};

const update = async (req, res) => {
  const foodId = Number(req.params.id);
  const { name, description, imageUrl, size, assetId } = req.body;

  try {
    const existing = await prisma.food.findUnique({ where: { id: foodId }, select: FOOD_SELECT });
    if (!existing) return res.status(404).json({ error: 'Comida no encontrada' });

    const nextImageUrl = imageUrl !== undefined ? imageUrl : existing.imageUrl;
    if (typeof nextImageUrl !== 'string' || !nextImageUrl.trim()) {
      return res.status(400).json({ error: 'Falta la imagen de la comida' });
    }
    const parsedAssetId = assetId !== undefined ? validateAssetId(assetId) : existing.assetId;
    if (!parsedAssetId) {
      return res.status(400).json({ error: 'Falta el modelo 3D de la comida' });
    }
    const finalSize = normalizeSize(size, existing.size);

    const updated = await prisma.food.update({
      where: { id: foodId },
      data: {
        name: name !== undefined ? name : undefined,
        description: description !== undefined ? description : undefined,
        imageUrl: nextImageUrl.trim(),
        size: finalSize,
        hungerRestore: HUNGER_BY_SIZE[finalSize],
        assetId: parsedAssetId,
      },
      select: FOOD_SELECT,
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo actualizar la comida', details: err.message });
  }
};

const remove = async (req, res) => {
  const foodId = Number(req.params.id);

  try {
    const food = await prisma.food.findUnique({ where: { id: foodId } });
    if (!food) return res.status(404).json({ error: 'Comida no encontrada' });

    await prisma.food.delete({ where: { id: foodId } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo eliminar la comida', details: err.message });
  }
};

module.exports = { list, getById, create, update, remove };
