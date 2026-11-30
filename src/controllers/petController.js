const prisma = require('../lib/prisma');
const { createNotification } = require('./notificationController');
const { memberOf, isPetHiddenBy } = require('../lib/membership');
const { withLiveStats, persistableStats } = require('../lib/petStats');
const { tierFromScore, healFromTier } = require('../lib/commitAnalysis');

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const COLOR_FIELDS = ['bodyColor', 'healthColor', 'hungerColor', 'happinessColor'];

function validateColor(value, field) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    const error = new Error(`${field} debe ser un color hexadecimal #RRGGBB`);
    error.status = 400;
    throw error;
  }
  return value.toUpperCase();
}

async function canAccess(pet, user, { allowHidden = false } = {}) {
  if (user.isAdmin) return true;
  if (pet.project.ownerId === user.id) return true;
  const member = await memberOf(pet.project.id, user.id);
  if (!member) return false;
  if (!allowHidden) {
    const hidden = await isPetHiddenBy(pet.id, user.id);
    if (hidden) return false;
  }
  return true;
}

const getPet = async (req, res) => {
  const petId = Number(req.params.id);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: {
        project: { select: { id: true, name: true, fullName: true, ownerId: true } },
        items: { include: { item: { include: { asset: true } } } },
      },
    });

    if (!pet) return res.status(404).json({ error: 'Mascota no encontrada' });

    if (!(await canAccess(pet, req.user))) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    res.json(withLiveStats(pet));
  } catch (err) {
    res.status(500).json({ error: 'No se pudo obtener la mascota', details: err.message });
  }
};

const updatePet = async (req, res) => {
  const petId = Number(req.params.id);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });

    if (!pet || !(await canAccess(pet, req.user))) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    const { name, health, hunger, happiness, imageUrl, lifeBranch } = req.body;

    const colors = {};
    for (const field of COLOR_FIELDS) {
      const value = validateColor(req.body[field], field);
      if (value !== undefined) colors[field] = value;
    }

    // updatedAt is the decay base and Prisma moves it on every update: save the
    // decayed stats so a rename or a color change doesn't refill hunger.
    const current = persistableStats(pet);
    const updated = await prisma.pet.update({
      where: { id: petId },
      data: {
        name: name !== undefined ? name : undefined,
        health: health !== undefined ? health : current.health,
        hunger: hunger !== undefined ? hunger : current.hunger,
        happiness: happiness !== undefined ? happiness : current.happiness,
        imageUrl: imageUrl !== undefined ? imageUrl : undefined,
        lifeBranch: lifeBranch !== undefined ? lifeBranch : undefined,
        ...colors,
      },
      include: { items: { include: { item: { include: { asset: true } } } } },
    });

    res.json(withLiveStats(updated));
  } catch (err) {
    res
      .status(err.status || 500)
      .json({ error: err.status ? err.message : 'No se pudo actualizar la mascota', details: err.message });
  }
};

const feedPet = async (req, res) => {
  const petId = Number(req.params.id);
  const commitId = Number(req.body?.commitId);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });

    if (!pet || !(await canAccess(pet, req.user))) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    if (!commitId) {
      return res.status(400).json({ error: 'Se requiere el platillo (commitId) con el que alimentar' });
    }

    const analysis = await prisma.commitAnalysis.findUnique({
      where: { id: commitId },
    });

    if (!analysis || analysis.projectId !== pet.projectId) {
      return res.status(404).json({ error: 'Platillo no encontrado para esta mascota' });
    }
    if (analysis.fedAt) {
      return res.status(400).json({ error: 'Este platillo ya fue comido' });
    }

    const tier = tierFromScore(analysis.score);
    const heal = healFromTier(tier);

    const current = withLiveStats(pet);
    const restoredHunger = Math.min(100, current.hunger + heal.hungerRestore);
    const restoredHealth = Math.min(100, current.health + heal.health);

    const data = {
      happiness: Math.max(0, Math.min(100, current.happiness)),
      hunger: restoredHunger,
      health: restoredHealth,
    };

    await prisma.$transaction([
      prisma.pet.update({ where: { id: petId }, data }),
      prisma.commitAnalysis.update({
        where: { id: commitId },
        data: { fedAt: new Date() },
      }),
    ]);

    const updated = await prisma.pet.findUnique({ where: { id: petId } });

    res.json({
      pet: withLiveStats(updated),
      dish: { commitId, tier, healed: heal },
    });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo alimentar a la mascota', details: err.message });
  }
};

const hidePet = async (req, res) => {
  const petId = Number(req.params.id);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet || !(await canAccess(pet, req.user))) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    await prisma.petHidden.upsert({
      where: { petId_userId: { petId, userId: req.user.id } },
      update: {},
      create: { petId, userId: req.user.id },
    });

    res.json({ ok: true, hidden: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo ocultar la mascota', details: err.message });
  }
};

const unhidePet = async (req, res) => {
  const petId = Number(req.params.id);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet || !(await canAccess(pet, req.user))) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    await prisma.petHidden.deleteMany({
      where: { petId, userId: req.user.id },
    });

    res.json({ ok: true, hidden: false });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo mostrar la mascota', details: err.message });
  }
};

const deletePet = async (req, res) => {
  const petId = Number(req.params.id);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });

    if (!pet) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    const isOwner = pet.project.ownerId === req.user.id;
    const isAdmin = req.user.isAdmin;
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Solo el dueño del repositorio puede eliminar la mascota de forma definitiva. Usa ocultar si no quieres verla.' });
    }

    const reason = req.body?.reason;
    const owner = await prisma.user.findUnique({
      where: { id: pet.project.ownerId },
      select: { id: true },
    });

    if (owner && owner.id !== req.user.id && reason && reason.trim()) {
      await createNotification(req.app.locals, {
        userId: owner.id,
        type: 'pet_deleted',
        message: `Tu mascota "${pet.name}" del proyecto "${pet.project.name}" fue eliminada por un administrador. Motivo: ${reason.trim()}`,
        projectId: pet.projectId,
      });
    }

    await prisma.pet.delete({ where: { id: petId } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo eliminar la mascota', details: err.message });
  }
};

const addItem = async (req, res) => {
  const petId = Number(req.params.petId);
  const itemId = req.body?.itemId;

  if (!itemId) return res.status(400).json({ error: 'Falta el itemId' });

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet || !(await canAccess(pet, req.user))) return res.status(404).json({ error: 'Mascota no encontrada' });

    if (!req.user.isAdmin) {
      return res.status(403).json({ error: 'Solo administradores pueden añadir items' });
    }

    const item = await prisma.item.findUnique({ where: { id: Number(itemId) } });
    if (!item) return res.status(404).json({ error: 'Item no encontrado' });

    const existing = await prisma.petItem.findUnique({
      where: { petId_itemId: { petId, itemId: Number(itemId) } },
    });

    if (existing) {
      const updated = await prisma.petItem.update({
        where: { id: existing.id },
        data: { quantity: existing.quantity + 1 },
      });
      return res.json(updated);
    }

    const petItem = await prisma.petItem.create({
      data: { petId, itemId: Number(itemId) },
    });
    res.status(201).json(petItem);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo añadir el item', details: err.message });
  }
};

const removeItem = async (req, res) => {
  const petId = Number(req.params.petId);
  const itemId = Number(req.params.itemId);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet || !(await canAccess(pet, req.user))) return res.status(404).json({ error: 'Mascota no encontrada' });

    if (!req.user.isAdmin) {
      return res.status(403).json({ error: 'Solo administradores pueden quitar items' });
    }

    const petItem = await prisma.petItem.findUnique({
      where: { petId_itemId: { petId, itemId } },
      include: { item: true },
    });
    if (!petItem) return res.status(404).json({ error: 'Item no encontrado en la mascota' });

    const reason = req.body?.reason;

    const owner = await prisma.user.findUnique({
      where: { id: pet.project.ownerId },
      select: { id: true },
    });

    if (owner && owner.id !== req.user.id && reason && reason.trim()) {
      await createNotification(req.app.locals, {
        userId: owner.id,
        type: 'item_removed',
        message: `Se te quitó el item "${petItem.item.name}" de tu mascota "${pet.name}" (proyecto: ${pet.project.name}). Motivo: ${reason.trim()}`,
        projectId: pet.projectId,
      });
    }

    await prisma.petItem.delete({ where: { id: petItem.id } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo quitar el item', details: err.message });
  }
};

const equipItem = async (req, res) => {
  const petId = Number(req.params.petId);
  const itemId = Number(req.params.itemId);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet) return res.status(404).json({ error: 'Mascota no encontrada' });

    const isOwner = pet.project.ownerId === req.user.id;
    const isAdmin = req.user.isAdmin;
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'No tienes permiso para equipar items en esta mascota' });
    }

    const petItem = await prisma.petItem.findUnique({
      where: { petId_itemId: { petId, itemId } },
      include: { item: true },
    });
    if (!petItem) return res.status(404).json({ error: 'La mascota no posee este item' });
    if (!petItem.item.slot) return res.status(400).json({ error: 'Este item no es equipable' });

    const { slot } = req.body || {};
    if (slot !== undefined && slot !== petItem.item.slot) {
      return res.status(400).json({
        error: `El item es del slot ${petItem.item.slot}, no del slot ${slot}`,
      });
    }

    const swap = () =>
      prisma.$transaction(
        async (tx) => {
          await tx.petItem.updateMany({
            where: { petId, item: { slot: petItem.item.slot }, equipped: true },
            data: { equipped: false },
          });
          return tx.petItem.update({
            where: { petId_itemId: { petId, itemId } },
            data: { equipped: true },
            include: { item: true },
          });
        },
        { isolationLevel: 'Serializable' },
      );

    let equipped;
    try {
      equipped = await swap();
    } catch (err) {
      if (err.code !== 'P2034') throw err;
      equipped = await swap();
    }

    res.json(equipped);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo equipar el item', details: err.message });
  }
};

const unequipItem = async (req, res) => {
  const petId = Number(req.params.petId);
  const itemId = Number(req.params.itemId);

  try {
    const pet = await prisma.pet.findUnique({
      where: { id: petId },
      include: { project: true },
    });
    if (!pet) return res.status(404).json({ error: 'Mascota no encontrada' });

    const isOwner = pet.project.ownerId === req.user.id;
    const isAdmin = req.user.isAdmin;
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'No tienes permiso para desequipar items en esta mascota' });
    }

    const petItem = await prisma.petItem.findUnique({
      where: { petId_itemId: { petId, itemId } },
      include: { item: true },
    });
    if (!petItem) return res.status(404).json({ error: 'La mascota no posee este item' });

    const updated = await prisma.petItem.update({
      where: { petId_itemId: { petId, itemId } },
      data: { equipped: false },
      include: { item: true },
    });

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo desequipar el item', details: err.message });
  }
};

module.exports = { getPet, updatePet, feedPet, hidePet, unhidePet, deletePet, addItem, removeItem, equipItem, unequipItem };
