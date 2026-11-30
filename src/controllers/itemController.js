const prisma = require('../lib/prisma');

const VALID_SLOTS = ['HEAD', 'BODY', 'LEGS'];
const VALID_UNLOCK_TYPES = ['FREE', 'PURCHASE', 'LANGUAGE'];

const DEFAULT_TRANSFORM = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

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

function normalizeTransform(value) {
  if (value === undefined || value === null) return DEFAULT_TRANSFORM;

  const source = typeof value === 'string' ? JSON.parse(value) : value;
  const readTriple = (candidate, fallback) => {
    if (!Array.isArray(candidate) || candidate.length !== 3) return fallback;
    const parsed = candidate.map((n) => Number(n));
    return parsed.every((n) => Number.isFinite(n)) ? parsed : fallback;
  };

  return {
    position: readTriple(source.position, DEFAULT_TRANSFORM.position),
    rotation: readTriple(source.rotation, DEFAULT_TRANSFORM.rotation),
    scale: readTriple(source.scale, DEFAULT_TRANSFORM.scale),
  };
}

function serializeItem(item) {
  if (!item) return item;
  const { asset, ...rest } = item;
  return {
    ...rest,
    transform: normalizeTransform(item.transform),
    asset: asset
      ? {
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          url: asset.url,
          modelUrl: asset.url,
          mimeType: asset.mimeType,
          size: asset.size,
        }
      : null,
  };
}

async function validateItemPayload(payload) {
  const { slot, assetId, unlockType, requiredLanguage, transform, price, isActive } = payload;

  if (slot !== undefined && slot !== null && !VALID_SLOTS.includes(slot)) {
    return { error: 'Slot inválido. Debe ser HEAD, BODY o LEGS' };
  }

  if (unlockType !== undefined && !VALID_UNLOCK_TYPES.includes(unlockType)) {
    return { error: 'unlockType inválido. Usa FREE, PURCHASE o LANGUAGE' };
  }

  if (unlockType === 'LANGUAGE' && (!requiredLanguage || !String(requiredLanguage).trim())) {
    return { error: 'Indica el lenguaje requerido para desbloquear la prenda' };
  }

  if (price !== undefined && (!Number.isFinite(Number(price)) || Number(price) < 0)) {
    return { error: 'El precio debe ser un número mayor o igual a 0' };
  }

  if (isActive !== undefined && typeof isActive !== 'boolean') {
    return { error: 'isActive debe ser booleano' };
  }

  if (assetId !== undefined && assetId !== null) {
    const asset = await prisma.asset.findUnique({ where: { id: Number(assetId) } });
    if (!asset) return { error: 'Asset no encontrado' };
  }

  try {
    normalizeTransform(transform);
  } catch {
    return { error: 'La transformación 3D no es válida' };
  }

  return null;
}

const list = async (req, res) => {
  try {
    const items = await prisma.item.findMany({
      where: req.user?.isAdmin ? {} : { isActive: true },
      include: { asset: { select: ASSET_SELECT } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(items.map(serializeItem));
  } catch (err) {
    res.status(500).json({ error: 'No se pudieron cargar los items', details: err.message });
  }
};

const getById = async (req, res) => {
  try {
    const item = await prisma.item.findUnique({
      where: { id: Number(req.params.id) },
      include: { asset: { select: ASSET_SELECT } },
    });
    if (!item) return res.status(404).json({ error: 'Item no encontrado' });
    res.json(serializeItem(item));
  } catch (err) {
    res.status(500).json({ error: 'No se pudo cargar el item', details: err.message });
  }
};

const create = async (req, res) => {
  const {
    name,
    description,
    imageUrl,
    price,
    category,
    slot,
    assetId,
    unlockType,
    requiredLanguage,
    transform,
    isActive,
  } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Falta el nombre del item' });
  }
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    return res.status(400).json({ error: 'Falta la imagen del equipable' });
  }
  if (assetId === undefined || assetId === null) {
    return res.status(400).json({ error: 'Falta el modelo 3D del equipable' });
  }

  const validation = await validateItemPayload({
    slot,
    assetId,
    unlockType,
    requiredLanguage,
    transform,
    price,
    isActive,
  });
  if (validation) return res.status(400).json(validation);

  try {
    const item = await prisma.item.create({
      data: {
        name: name.trim(),
        description: description ?? null,
        imageUrl: imageUrl.trim(),
        price: Number.isFinite(Number(price)) ? Math.max(0, Number(price)) : 0,
        category: category ?? null,
        slot: slot ?? null,
        assetId: assetId !== undefined && assetId !== null ? Number(assetId) : null,
        unlockType: unlockType ?? 'PURCHASE',
        requiredLanguage: requiredLanguage ? String(requiredLanguage).trim() : null,
        transform: normalizeTransform(transform),
        isActive: isActive !== undefined ? isActive : true,
      },
      include: { asset: { select: ASSET_SELECT } },
    });
    res.status(201).json(serializeItem(item));
  } catch (err) {
    res.status(500).json({ error: 'No se pudo crear el item', details: err.message });
  }
};

const update = async (req, res) => {
  const itemId = Number(req.params.id);
  const {
    name,
    description,
    imageUrl,
    price,
    category,
    slot,
    assetId,
    unlockType,
    requiredLanguage,
    transform,
    isActive,
  } = req.body;

  try {
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item) return res.status(404).json({ error: 'Item no encontrado' });

    const nextImageUrl = imageUrl !== undefined ? imageUrl : item.imageUrl;
    const nextAssetId = assetId !== undefined ? assetId : item.assetId;
    if (typeof nextImageUrl !== 'string' || !nextImageUrl.trim()) {
      return res.status(400).json({ error: 'Falta la imagen del equipable' });
    }
    if (nextAssetId === undefined || nextAssetId === null) {
      return res.status(400).json({ error: 'Falta el modelo 3D del equipable' });
    }

    const validation = await validateItemPayload({
      slot,
      assetId: nextAssetId,
      unlockType,
      requiredLanguage,
      transform,
      price,
      isActive,
    });
    if (validation) return res.status(400).json(validation);

    const updated = await prisma.item.update({
      where: { id: itemId },
      data: {
        name: name !== undefined ? name : undefined,
        description: description !== undefined ? description : undefined,
        imageUrl: nextImageUrl.trim(),
        price: price !== undefined ? Math.max(0, Number(price)) : undefined,
        category: category !== undefined ? category : undefined,
        slot: slot !== undefined ? slot : undefined,
        assetId: Number(nextAssetId),
        unlockType: unlockType !== undefined ? unlockType : undefined,
        requiredLanguage:
          requiredLanguage !== undefined
            ? requiredLanguage
              ? String(requiredLanguage).trim()
              : null
            : undefined,
        transform: transform !== undefined ? normalizeTransform(transform) : undefined,
        isActive: isActive !== undefined ? isActive : undefined,
      },
      include: { asset: { select: ASSET_SELECT } },
    });
    res.json(serializeItem(updated));
  } catch (err) {
    res.status(500).json({ error: 'No se pudo actualizar el item', details: err.message });
  }
};

const remove = async (req, res) => {
  const itemId = Number(req.params.id);

  try {
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item) return res.status(404).json({ error: 'Item no encontrado' });

    await prisma.item.delete({ where: { id: itemId } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo eliminar el item', details: err.message });
  }
};

async function canUsePet(pet, user) {
  if (user.isAdmin) return true;
  if (pet.project.ownerId === user.id) return true;
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: pet.projectId, userId: user.id } },
  });
  return Boolean(member);
}

const unlock = async (req, res) => {
  const itemId = Number(req.params.id);
  const petId = Number(req.body?.petId);

  if (!petId) return res.status(400).json({ error: 'Falta la mascota (petId)' });

  try {
    const [item, pet] = await Promise.all([
      prisma.item.findUnique({
        where: { id: itemId },
        include: { asset: { select: ASSET_SELECT } },
      }),
      prisma.pet.findUnique({ where: { id: petId }, include: { project: true } }),
    ]);

    if (!item || !item.isActive) return res.status(404).json({ error: 'Item no encontrado' });
    if (!pet) return res.status(404).json({ error: 'Mascota no encontrada' });
    if (!(await canUsePet(pet, req.user))) {
      return res.status(403).json({ error: 'No tienes permiso para esta mascota' });
    }
    if (!item.slot) {
      return res.status(400).json({ error: 'Este item no es equipable' });
    }

    const existing = await prisma.petItem.findUnique({
      where: { petId_itemId: { petId, itemId } },
    });
    if (existing) {
      return res.status(409).json({ error: 'La mascota ya tiene esta prenda' });
    }

    if (item.unlockType === 'LANGUAGE') {
      const required = (item.requiredLanguage || '').trim();
      if (!required) {
        return res.status(400).json({ error: 'La prenda no tiene lenguaje configurado' });
      }
      const matchingProject = await prisma.project.findFirst({
        where: {
          mainLanguage: { equals: required, mode: 'insensitive' },
          OR: [{ ownerId: req.user.id }, { members: { some: { userId: req.user.id } } }],
        },
        select: { id: true, name: true },
      });
      if (!matchingProject) {
        return res.status(403).json({
          error: `Necesitas un proyecto en ${required} para desbloquear esta prenda`,
        });
      }
    }

    if (item.unlockType === 'PURCHASE') {
      const price = Math.max(0, item.price);
      if (req.user.coins < price) {
        return res.status(400).json({
          error: `Te faltan ${price - req.user.coins} monedas para comprar esta prenda`,
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: req.user.id },
          data: { coins: { decrement: price } },
        });
        const petItem = await tx.petItem.create({ data: { petId, itemId } });
        return { petItem, coins: user.coins };
      });

      return res.status(201).json({
        petItem: result.petItem,
        item: serializeItem(item),
        coins: result.coins,
      });
    }

    const petItem = await prisma.petItem.create({ data: { petId, itemId } });
    res.status(201).json({ petItem, item: serializeItem(item), coins: req.user.coins });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo desbloquear la prenda', details: err.message });
  }
};

module.exports = { list, getById, create, update, remove, unlock };
