import { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * The sale being rung up, from Simple Mode's SimpleCartContext: products at their price, plus
 * Quick sale lines for a typed amount. It stays while moving between screens and is cleared after
 * each sale and when the person signs out. Stock is checked here so the cashier hears "Only 2
 * left" straight away; the app checks again when the sale is saved.
 */
const CartContext = createContext(null);

const lineId = () => `line_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const round2 = (n) => Math.round(n * 100) / 100;

export function CartProvider({ children }) {
  const [items, setItems] = useState([]);
  const [customer, setCustomer] = useState(null);

  const inCart = useCallback((productId, list = items) => list
    .filter((item) => item.productId === productId)
    .reduce((sum, item) => sum + item.quantity, 0), [items]);

  /** @returns {string|null} why it could not be added */
  const addProduct = useCallback((product) => {
    const have = inCart(product.id);
    if (product.trackStock && have + 1 > product.quantity) {
      return product.quantity <= 0 ? `${product.name} is out of stock.` : `Only ${product.quantity} ${product.name} left.`;
    }
    setItems((prev) => {
      const existing = prev.find((item) => item.productId === product.id);
      if (existing) return prev.map((item) => (item.id === existing.id ? { ...item, quantity: item.quantity + 1 } : item));
      return [...prev, {
        id: lineId(),
        productId: product.id,
        name: product.name,
        unitPrice: Number(product.sellingPrice) || 0,
        quantity: 1,
        imageUrl: product.imageUrl || null,
        trackStock: product.trackStock,
        stock: product.quantity,
      }];
    });
    return null;
  }, [inCart]);

  const addQuickSale = useCallback((amount) => {
    setItems((prev) => [...prev, {
      id: lineId(),
      productId: null,
      name: 'Quick sale',
      unitPrice: round2(Math.max(0, Number(amount) || 0)),
      quantity: 1,
      imageUrl: null,
      trackStock: false,
      stock: null,
    }]);
  }, []);

  /** @returns {string|null} why the quantity could not be changed */
  const setQuantity = useCallback((lineIdValue, quantity) => {
    const line = items.find((item) => item.id === lineIdValue);
    if (!line) return null;
    if (quantity <= 0) {
      setItems((prev) => prev.filter((item) => item.id !== lineIdValue));
      return null;
    }
    if (line.trackStock && line.productId) {
      const others = inCart(line.productId) - line.quantity;
      if (others + quantity > line.stock) return `Only ${line.stock} ${line.name} left.`;
    }
    setItems((prev) => prev.map((item) => (item.id === lineIdValue ? { ...item, quantity } : item)));
    return null;
  }, [items, inCart]);

  /** After products change (a sale, a restock), so stock limits stay right. */
  const refreshStock = useCallback((products) => {
    const byId = new Map(products.map((p) => [p.id, p]));
    setItems((prev) => prev.map((item) => {
      const p = item.productId ? byId.get(item.productId) : null;
      return p ? { ...item, stock: p.quantity, trackStock: p.trackStock, unitPrice: p.sellingPrice, name: p.name, imageUrl: p.imageUrl } : item;
    }));
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    setCustomer(null);
  }, []);

  const total = round2(items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
  const count = items.reduce((sum, item) => sum + item.quantity, 0);

  const value = useMemo(() => ({
    items, customer, setCustomer, addProduct, addQuickSale, setQuantity, refreshStock, clear, total, count,
  }), [items, customer, addProduct, addQuickSale, setQuantity, refreshStock, clear, total, count]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
