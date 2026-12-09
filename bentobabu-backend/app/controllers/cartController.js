const mongoose = require('mongoose');
const { Cart, Product, DailyMenu, SystemSetting } = require('../models');
const { getKolkataDateString } = require('../utils/businessDate');
const DailyInventoryService = require('../services/dailyInventoryService');
const { stripHtmlTags } = require('../utils/sanitizer');

const MAX_SPECIAL_INSTRUCTIONS_LENGTH = 200;

function parseSpecialInstructions(rawValue) {
  if (rawValue === undefined) {
    return { provided: false, value: '' };
  }
  if (typeof rawValue !== 'string') {
    return {
      provided: true,
      error: 'Special instructions must be a string',
    };
  }
  const stripped = stripHtmlTags(rawValue).trim();
  if (stripped.length > MAX_SPECIAL_INSTRUCTIONS_LENGTH) {
    return {
      provided: true,
      error: `Special instructions cannot exceed ${MAX_SPECIAL_INSTRUCTIONS_LENGTH} characters`,
    };
  }
  return { provided: true, value: stripped };
}

class CartController {
  /**
   * Helper to check whether a product is available on today's business date
   */
  static async checkProductAvailabilityToday(productId, masterProduct = null) {
    let prod = masterProduct;
    if (!prod) {
      prod = await Product.findById(productId).select('isAvailable isActive name').lean();
    }
    if (!prod || !prod.isActive || !prod.isAvailable) {
      return false;
    }

    const todayStr = getKolkataDateString();
    const inv = await DailyInventoryService.getOrCreateDailyInventory(productId, todayStr);
    if (inv && inv.isManuallyDisabled) {
      return false;
    }

    const dailyMenu = await DailyMenu.findOne({ date: todayStr, isPublished: true }).lean();

    if (dailyMenu && Array.isArray(dailyMenu.items)) {
      const match = dailyMenu.items.find((it) => {
        const idStr = it.product?._id ? it.product._id.toString() : it.product?.toString();
        return idStr === productId.toString();
      });
      if (match !== undefined) {
        return Boolean(match.isAvailable);
      }
    }

    return true;
  }

  /**
   * Helper to format and compute live cart items and totals
   */
  static async calculateCart(cart) {
    if (!cart) {
      return {
        items: [],
        itemCount: 0,
        itemTotal: 0,
        isAllOrderable: true,
      };
    }

    let populatedCart = cart;
    if (!cart.populated || !cart.populated('items.product')) {
      populatedCart = await Cart.findById(cart._id).populate({
        path: 'items.product',
        select: 'name slug images price stockQuantity isAvailable isActive dietaryTags hasVariants variantLabel variants',
      });
    }

    if (!populatedCart) {
      return {
        items: [],
        itemCount: 0,
        itemTotal: 0,
        isAllOrderable: true,
      };
    }

    const todayStr = getKolkataDateString();
    const dailyMenu = await DailyMenu.findOne({ date: todayStr, isPublished: true }).lean();
    const dailyMap = new Map();
    if (dailyMenu && Array.isArray(dailyMenu.items)) {
      dailyMenu.items.forEach((it) => {
        const idStr = it.product?._id ? it.product._id.toString() : it.product?.toString();
        if (idStr) dailyMap.set(idStr, Boolean(it.isAvailable));
      });
    }

    let totalPaise = 0;
    let allOrderable = true;
    const calculatedItems = [];

    const productIds = populatedCart.items.filter((it) => it.product).map((it) => it.product._id);
    const dailyInvMap = await DailyInventoryService.getInventoryMapForDate(productIds, todayStr);

    for (const item of populatedCart.items) {
      if (!item.product) continue;

      const p = item.product;
      const inv = dailyInvMap.get(p._id.toString());
      const effectiveStock = inv !== undefined ? inv.remainingStock : (p.stockQuantity || 0);
      const isManuallyDisabled = inv?.isManuallyDisabled || !p.isAvailable;

      const isAvailableToday =
        !isManuallyDisabled &&
        (!dailyMap.has(p._id.toString()) || dailyMap.get(p._id.toString()) === true);

      const isSufficientStock = effectiveStock >= item.quantity;

      let unitPrice = p.price;
      let variantName = null;
      const variantIdStr = item.variantId ? item.variantId.toString() : null;
      let variantUnavailable = false;

      if (p.hasVariants) {
        const matchedVariant = Array.isArray(p.variants)
          ? p.variants.find((v) => v._id && v._id.toString() === variantIdStr)
          : null;

        if (!matchedVariant) {
          variantUnavailable = true;
        } else {
          unitPrice = matchedVariant.price;
          variantName = matchedVariant.name;
          if (matchedVariant.isAvailable === false) {
            variantUnavailable = true;
          }
        }
      }

      const isOrderable = p.isActive && isAvailableToday && isSufficientStock && !variantUnavailable;

      if (!isOrderable) {
        allOrderable = false;
      }

      // Precise financial calculation using integer paise
      const unitPricePaise = Math.round(unitPrice * 100);
      const subtotalPaise = unitPricePaise * item.quantity;

      if (isOrderable) {
        totalPaise += subtotalPaise;
      }

      calculatedItems.push({
        product: {
          id: p._id.toString(),
          name: p.name,
          slug: p.slug,
          images: p.images,
          price: p.price,
          stockQuantity: effectiveStock,
          isAvailable: isAvailableToday,
          isActive: p.isActive,
          dietaryTags: p.dietaryTags,
          hasVariants: Boolean(p.hasVariants),
          variantLabel: p.variantLabel || 'Choose Option',
          variants: p.variants || [],
        },
        variantId: variantIdStr,
        variantName: variantName || null,
        quantity: item.quantity,
        specialInstructions: typeof item.specialInstructions === 'string' ? item.specialInstructions : '',
        unitPrice,
        subtotal: subtotalPaise / 100,
        isOrderable,
        orderableReason: !p.isActive
          ? 'Product is no longer available'
          : isManuallyDisabled
          ? 'Product is currently unavailable'
          : !isAvailableToday
          ? "Product is not available on today's menu"
          : variantUnavailable
          ? (variantName ? `Variant "${variantName}" is currently unavailable` : 'Selected option is no longer available')
          : !isSufficientStock
          ? effectiveStock <= 0
            ? 'Sold out for today'
            : `Only ${effectiveStock} packet(s) left in stock`
          : null,
      });
    }

    const minOrderSetting = await SystemSetting.findOne({
      key: { $in: ['MINIMUM_ORDER_VALUE', 'MINIMUM_ORDER_AMOUNT'] },
    }).lean();
    const minimumOrderValue = (minOrderSetting && typeof minOrderSetting.value === 'number')
      ? minOrderSetting.value
      : 0;

    return {
      items: calculatedItems,
      itemCount: calculatedItems.length,
      itemTotal: totalPaise / 100,
      isAllOrderable: allOrderable,
      minimumOrderValue,
      minimumOrderAmount: minimumOrderValue,
    };
  }

  /**
   * GET /api/v1/cart
   * Return the authenticated customer's cart with live server-side calculations
   */
  static async getCart(req, res, next) {
    try {
      let cart = await Cart.findOne({ user: req.user.id });

      if (!cart) {
        cart = await Cart.create({ user: req.user.id, items: [] });
      }

      const data = await CartController.calculateCart(cart);

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/cart/merge
   * Atomically merge guest/local cart items into the authenticated customer's MongoDB cart
   */
  static async mergeCart(req, res, next) {
    try {
      const { items } = req.body;

      let cart = await Cart.findOne({ user: req.user.id });
      if (!cart) {
        cart = new Cart({ user: req.user.id, items: [] });
      }

      if (Array.isArray(items) && items.length > 0) {
        for (const item of items) {
          const parsedInstructions = parseSpecialInstructions(item?.specialInstructions);
          if (parsedInstructions.error) {
            return res.status(400).json({
              success: false,
              message: parsedInstructions.error,
            });
          }

          const productId = item.productId || item.product?.id || item.product?._id;
          const rawVariantId = item.variantId || item.variant?.id || item.variant?._id || item.variant || null;
          const qty = parseInt(item.quantity, 10);

          if (!productId || !mongoose.Types.ObjectId.isValid(productId) || !Number.isInteger(qty) || qty < 1) {
            continue;
          }

          const product = await Product.findById(productId);
          if (!product || !product.isActive || !product.isAvailable) {
            continue;
          }

          let resolvedVariantId = null;
          if (product.hasVariants) {
            if (!rawVariantId || !mongoose.Types.ObjectId.isValid(rawVariantId)) {
              continue;
            }
            const matchedVariant = Array.isArray(product.variants)
              ? product.variants.find((v) => v._id && v._id.toString() === rawVariantId.toString())
              : null;
            if (!matchedVariant || matchedVariant.isAvailable === false) {
              continue;
            }
            resolvedVariantId = matchedVariant._id;
          }

          const targetVariantStr = resolvedVariantId ? resolvedVariantId.toString() : null;
          const existingIndex = cart.items.findIndex(
            (i) =>
              i.product.toString() === productId.toString() &&
              (i.variantId ? i.variantId.toString() : null) === targetVariantStr
          );

          if (existingIndex > -1) {
            const newTotal = Math.min(product.stockQuantity, Math.max(cart.items[existingIndex].quantity, qty));
            cart.items[existingIndex].quantity = newTotal;
            if (parsedInstructions.provided) {
              cart.items[existingIndex].specialInstructions = parsedInstructions.value;
            }
          } else {
            cart.items.push({
              product: product._id,
              variantId: resolvedVariantId,
              quantity: Math.min(product.stockQuantity, qty),
              specialInstructions: parsedInstructions.provided ? parsedInstructions.value : '',
            });
          }
        }
        await cart.save();
      }

      const data = await CartController.calculateCart(cart);

      res.status(200).json({
        success: true,
        message: 'Cart synchronized successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/cart/items
   * Add a product to the authenticated customer's cart
   */
  static async addItem(req, res, next) {
    try {
      const { productId, quantity, variantId, specialInstructions } = req.body;

      const parsedInstructions = parseSpecialInstructions(specialInstructions);
      if (parsedInstructions.error) {
        return res.status(400).json({
          success: false,
          message: parsedInstructions.error,
        });
      }

      if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
        return res.status(400).json({
          success: false,
          message: 'Valid Product identifier is required',
        });
      }

      const qty = parseInt(quantity, 10);
      if (!Number.isInteger(qty) || qty < 1) {
        return res.status(400).json({
          success: false,
          message: 'Quantity must be a positive integer (minimum 1)',
        });
      }

      // Fetch live product from database to verify status and stock
      const product = await Product.findById(productId);
      if (!product || !product.isActive) {
        return res.status(404).json({
          success: false,
          message: 'Product not found or inactive',
        });
      }

      if (!product.isAvailable) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is currently unavailable and cannot be ordered`,
        });
      }

      // Validate variant if product has variants
      let resolvedVariantId = null;
      if (product.hasVariants) {
        if (!variantId) {
          return res.status(400).json({
            success: false,
            message: `Please select an option for "${product.name}"`,
          });
        }
        if (!mongoose.Types.ObjectId.isValid(variantId)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid variant identifier',
          });
        }
        const matchedVariant = Array.isArray(product.variants)
          ? product.variants.find((v) => v._id && v._id.toString() === variantId.toString())
          : null;
        if (!matchedVariant) {
          return res.status(400).json({
            success: false,
            message: 'Selected variant is invalid or no longer exists',
          });
        }
        if (matchedVariant.isAvailable === false) {
          return res.status(400).json({
            success: false,
            message: `Option "${matchedVariant.name}" is currently unavailable`,
          });
        }
        resolvedVariantId = matchedVariant._id;
      }

      const isAvailableToday = await CartController.checkProductAvailabilityToday(productId, product);
      if (!isAvailableToday) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is not available on today's menu`,
        });
      }

      const todayStr = getKolkataDateString();
      const dailyInv = await DailyInventoryService.getOrCreateDailyInventory(productId, todayStr);
      const effectiveStock = dailyInv ? dailyInv.remainingStock : product.stockQuantity;

      if (effectiveStock < qty) {
        return res.status(400).json({
          success: false,
          code: 'ITEM_CAPACITY_EXCEEDED',
          message:
            effectiveStock <= 0
              ? `"${product.name}" is sold out for today.`
              : `Insufficient stock. Only ${effectiveStock} packet(s) available for today.`,
        });
      }

      let cart = await Cart.findOne({ user: req.user.id });
      if (!cart) {
        cart = new Cart({ user: req.user.id, items: [] });
      }

      const targetVariantStr = resolvedVariantId ? resolvedVariantId.toString() : null;
      const existingIndex = cart.items.findIndex(
        (i) =>
          i.product.toString() === productId &&
          (i.variantId ? i.variantId.toString() : null) === targetVariantStr
      );

      if (existingIndex > -1) {
        const newTotalQuantity = cart.items[existingIndex].quantity + qty;
        if (newTotalQuantity > effectiveStock) {
          return res.status(400).json({
            success: false,
            code: 'ITEM_CAPACITY_EXCEEDED',
            message: `Cannot add more. Total in cart (${newTotalQuantity}) would exceed available stock (${effectiveStock})`,
          });
        }
        cart.items[existingIndex].quantity = newTotalQuantity;
        if (parsedInstructions.provided) {
          cart.items[existingIndex].specialInstructions = parsedInstructions.value;
        }
      } else {
        cart.items.push({
          product: product._id,
          variantId: resolvedVariantId,
          quantity: qty,
          specialInstructions: parsedInstructions.provided ? parsedInstructions.value : '',
        });
      }

      await cart.save();
      const data = await CartController.calculateCart(cart);

      res.status(200).json({
        success: true,
        message: 'Product added to cart successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/cart/items/bulk
   * Atomically validate and add multiple non-variant products to the authenticated customer's cart
   */
  static async addItemsBulk(req, res, next) {
    try {
      const rawItems = req.body?.items;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'A non-empty items array is required',
        });
      }

      const seen = new Set();
      const requestedItems = [];
      for (const entry of rawItems) {
        const pid = entry?.productId ? String(entry.productId).trim() : '';
        if (!pid || !mongoose.Types.ObjectId.isValid(pid)) {
          return res.status(400).json({
            success: false,
            message: 'Valid Product identifier is required for every item',
          });
        }
        if (seen.has(pid)) {
          return res.status(400).json({
            success: false,
            message: 'Duplicate products are not allowed in bulk cart addition',
          });
        }
        seen.add(pid);

        const rawQty = entry?.quantity;
        const qty = typeof rawQty === 'boolean' || rawQty === null || rawQty === '' ? NaN : Number(rawQty);
        if (!Number.isInteger(qty) || qty < 1) {
          return res.status(400).json({
            success: false,
            message: 'Quantity must be a positive integer (minimum 1)',
          });
        }
        requestedItems.push({ productId: pid, quantity: qty });
      }

      const productIds = requestedItems.map((it) => it.productId);
      const todayStr = getKolkataDateString();

      const [products, dailyMenu, dailyInvMap, existingCart] = await Promise.all([
        Product.find({ _id: { $in: productIds } })
          .select('_id name isActive isAvailable hasVariants stockQuantity')
          .lean(),
        DailyMenu.findOne({ date: todayStr, isPublished: true }).lean(),
        DailyInventoryService.getInventoryMapForDate(productIds, todayStr),
        Cart.findOne({ user: req.user.id }),
      ]);

      const productMap = new Map(products.map((p) => [p._id.toString(), p]));
      const dailyMap = new Map();
      if (dailyMenu && Array.isArray(dailyMenu.items)) {
        dailyMenu.items.forEach((it) => {
          const idStr = it.product?._id ? it.product._id.toString() : it.product?.toString();
          if (idStr) dailyMap.set(idStr, Boolean(it.isAvailable));
        });
      }

      const cart = existingCart || new Cart({ user: req.user.id, items: [] });
      const candidateUpdates = [];

      for (const reqItem of requestedItems) {
        const product = productMap.get(reqItem.productId);
        if (!product) {
          return res.status(404).json({
            success: false,
            message: `Product not found (${reqItem.productId})`,
          });
        }
        if (!product.isActive) {
          return res.status(400).json({
            success: false,
            message: `"${product.name}" is inactive and cannot be added to cart`,
          });
        }
        if (!product.isAvailable) {
          return res.status(400).json({
            success: false,
            message: `"${product.name}" is currently unavailable and cannot be ordered`,
          });
        }
        if (product.hasVariants) {
          return res.status(400).json({
            success: false,
            message: `"${product.name}" has variants and cannot be added through this operation`,
          });
        }

        const inv = dailyInvMap.get(reqItem.productId);
        const isManuallyDisabled = Boolean(inv?.isManuallyDisabled);
        const isMenuAvailable = !dailyMap.has(reqItem.productId) || dailyMap.get(reqItem.productId) === true;
        if (isManuallyDisabled || !isMenuAvailable) {
          return res.status(400).json({
            success: false,
            message: `"${product.name}" is not available on today's menu`,
          });
        }

        const effectiveStock = inv !== undefined ? inv.remainingStock : (product.stockQuantity || 0);
        const existingIndex = cart.items.findIndex(
          (i) => i.product.toString() === reqItem.productId && !i.variantId
        );
        const existingQty = existingIndex > -1 ? cart.items[existingIndex].quantity : 0;
        const newTotalQuantity = existingQty + reqItem.quantity;

        if (newTotalQuantity > effectiveStock) {
          return res.status(400).json({
            success: false,
            code: 'ITEM_CAPACITY_EXCEEDED',
            message:
              effectiveStock <= 0
                ? `"${product.name}" is sold out for today.`
                : `Insufficient stock for "${product.name}". Only ${effectiveStock} packet(s) available for today.`,
          });
        }

        candidateUpdates.push({
          product,
          existingIndex,
          quantity: reqItem.quantity,
          newTotalQuantity,
        });
      }

      for (const upd of candidateUpdates) {
        if (upd.existingIndex > -1) {
          cart.items[upd.existingIndex].quantity = upd.newTotalQuantity;
        } else {
          cart.items.push({
            product: upd.product._id,
            variantId: null,
            quantity: upd.quantity,
          });
        }
      }

      await cart.save();
      const data = await CartController.calculateCart(cart);

      return res.status(200).json({
        success: true,
        message: 'Products added to cart successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/cart/items/:productId
   * Update quantity of an existing item in the cart
   */
  static async updateItemQuantity(req, res, next) {
    try {
      const { productId } = req.params;
      const { quantity, variantId, specialInstructions } = req.body;
      const queryVariantId = req.query.variantId;
      const targetVariant = variantId !== undefined ? variantId : queryVariantId;

      const parsedInstructions = parseSpecialInstructions(specialInstructions);
      if (parsedInstructions.error) {
        return res.status(400).json({
          success: false,
          message: parsedInstructions.error,
        });
      }

      if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
        return res.status(400).json({
          success: false,
          message: 'Valid Product identifier is required',
        });
      }

      const isInstructionsOnlyUpdate = quantity === undefined && parsedInstructions.provided;
      let qty = null;
      if (!isInstructionsOnlyUpdate) {
        qty = parseInt(quantity, 10);
        if (!Number.isInteger(qty) || qty < 1) {
          return res.status(400).json({
            success: false,
            message: 'Quantity must be a positive integer (minimum 1)',
          });
        }
      }

      const product = await Product.findById(productId);
      if (!product || !product.isActive) {
        return res.status(404).json({
          success: false,
          message: 'Product not found or inactive',
        });
      }

      if (!product.isAvailable) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is currently unavailable and cannot be ordered`,
        });
      }

      const isAvailableToday = await CartController.checkProductAvailabilityToday(productId, product);
      if (!isAvailableToday) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is not available on today's menu`,
        });
      }

      const todayStr = getKolkataDateString();
      const dailyInv = await DailyInventoryService.getOrCreateDailyInventory(productId, todayStr);
      const effectiveStock = dailyInv ? dailyInv.remainingStock : product.stockQuantity;

      if (!isInstructionsOnlyUpdate && qty > effectiveStock) {
        return res.status(400).json({
          success: false,
          code: 'ITEM_CAPACITY_EXCEEDED',
          message:
            effectiveStock <= 0
              ? `"${product.name}" is sold out for today.`
              : `Requested quantity exceeds available stock of ${effectiveStock}`,
        });
      }

      const cart = await Cart.findOne({ user: req.user.id });
      if (!cart) {
        return res.status(404).json({
          success: false,
          message: 'Cart not found',
        });
      }

      const targetVariantStr = targetVariant ? targetVariant.toString() : null;
      const itemIndex = cart.items.findIndex(
        (i) =>
          i.product.toString() === productId &&
          (targetVariantStr !== null
            ? (i.variantId ? i.variantId.toString() : null) === targetVariantStr
            : true)
      );

      if (itemIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Item not found in cart',
        });
      }

      if (!isInstructionsOnlyUpdate) {
        cart.items[itemIndex].quantity = qty;
      }
      if (parsedInstructions.provided) {
        cart.items[itemIndex].specialInstructions = parsedInstructions.value;
      }
      await cart.save();
      const data = await CartController.calculateCart(cart);

      res.status(200).json({
        success: true,
        message: 'Cart item updated successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/cart/items/:productId
   * Remove a single product from the customer's cart
   */
  static async removeItem(req, res, next) {
    try {
      const { productId } = req.params;
      const targetVariant = req.body?.variantId || req.query?.variantId || null;

      if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
        return res.status(400).json({
          success: false,
          message: 'Valid Product identifier is required',
        });
      }

      const cart = await Cart.findOne({ user: req.user.id });
      if (cart) {
        const targetVariantStr = targetVariant ? targetVariant.toString() : null;
        if (targetVariantStr !== null) {
          cart.items = cart.items.filter(
            (i) =>
              !(
                i.product.toString() === productId &&
                (i.variantId ? i.variantId.toString() : null) === targetVariantStr
              )
          );
        } else {
          cart.items = cart.items.filter(
            (i) => i.product.toString() !== productId
          );
        }
        await cart.save();
      }

      const data = await CartController.calculateCart(cart);

      res.status(200).json({
        success: true,
        message: 'Item removed from cart successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/cart
   * Clear all items from the customer's cart
   */
  static async clearCart(req, res, next) {
    try {
      const cart = await Cart.findOne({ user: req.user.id });
      if (cart) {
        cart.items = [];
        await cart.save();
      }

      res.status(200).json({
        success: true,
        message: 'Cart cleared successfully',
        data: {
          items: [],
          itemCount: 0,
          itemTotal: 0,
          isAllOrderable: true,
        },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = CartController;

