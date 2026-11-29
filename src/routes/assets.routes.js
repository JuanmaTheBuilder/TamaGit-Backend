const { Router } = require('express');
const assetController = require('../controllers/assetController');
const { verifyToken, requireAdmin } = require('../middlewares/auth.middleware');

const router = Router();

// Público: el cargador de GLB de la app necesita descargar el binario sin headers.
router.get('/:id/model', assetController.getModel);

router.use(verifyToken);

router.get('/', requireAdmin, assetController.list);
router.get('/:id', requireAdmin, assetController.getById);
router.post('/', requireAdmin, assetController.create);
router.delete('/:id', requireAdmin, assetController.remove);

module.exports = router;
