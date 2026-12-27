// Local demonstration repository for immutable order snapshots.
// The storage adapter can later be replaced by an API-backed implementation.
// A future payment provider must call this through a backend after webhook
// signature and payment validation; no browser flag is a payment approval.
(() => {
  const STORAGE_KEY = "store-orders.v1";
  const STORAGE_VERSION = 1;
  const STATUSES = new Set(["pending", "confirmed", "canceled"]);

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

  function validateOrder(order) {
    if (!isRecord(order) || typeof order.id !== "string" || !order.id || typeof order.number !== "string" || !order.number) return "Identificação do pedido inválida.";
    if (typeof order.createdAt !== "string" || !Number.isFinite(Date.parse(order.createdAt))) return "Data do pedido inválida.";
    if (!isRecord(order.customer) || !String(order.customer.name || "").trim() || !String(order.customer.phone || "").trim() || !String(order.customer.address || "").trim()) return "Dados do cliente incompletos.";
    if (!Array.isArray(order.items) || order.items.length === 0) return "O pedido precisa ter pelo menos um produto.";
    for (const item of order.items) {
      if (!isRecord(item) || typeof item.productId !== "string" || typeof item.sku !== "string" || !item.sku.trim() ||
          typeof item.name !== "string" || !item.name.trim() || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
          !Number.isFinite(item.unitPrice) || item.unitPrice < 0 || !Number.isFinite(item.lineTotal) ||
          Math.abs(item.lineTotal - item.unitPrice * item.quantity) > 0.000001) return "Há um item inválido no pedido.";
    }
    const sum = order.items.reduce((total, item) => total + item.lineTotal, 0);
    if (!Number.isFinite(order.total) || Math.abs(sum - order.total) > 0.000001) return "O total do pedido não corresponde aos itens.";
    if (!STATUSES.has(order.status)) return "Status de pedido inválido.";
    if (order.confirmationSource !== null && order.confirmationSource !== undefined && !["admin", "payment-provider"].includes(order.confirmationSource)) return "Origem de confirmação inválida.";
    if (order.paymentMethod !== null && order.paymentMethod !== undefined && typeof order.paymentMethod !== "string") return "Forma de pagamento inválida.";
    try { clone(order); } catch (error) { return "O pedido precisa ser compatível com armazenamento JSON."; }
    return "";
  }

  function validateOrders(orders) {
    if (!Array.isArray(orders)) return "A lista de pedidos é inválida.";
    const ids = new Set();
    const numbers = new Set();
    for (const order of orders) {
      const error = validateOrder(order);
      if (error) return error;
      if (ids.has(order.id) || numbers.has(order.number)) return "Há identificadores de pedido duplicados.";
      ids.add(order.id);
      numbers.add(order.number);
    }
    return "";
  }

  function createLocalStorageAdapter() {
    return {
      get(key) { return window.localStorage.getItem(key); },
      set(key, value) { window.localStorage.setItem(key, value); }
    };
  }

  function createRepository(adapter) {
    const storage = adapter || createLocalStorageAdapter();
    let orders = [];
    let state = { source: "defaults", persistent: false, message: "" };
    try {
      const raw = storage.get(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (!isRecord(saved) || saved.version !== STORAGE_VERSION) throw new Error("Versão de pedidos não reconhecida.");
        const error = validateOrders(saved.orders);
        if (error) throw new Error(error);
        orders = clone(saved.orders);
        state = { source: "local", persistent: true, message: "" };
      }
    } catch (error) {
      state = { source: "defaults-after-invalid-data", persistent: false, message: "Os pedidos locais são inválidos ou indisponíveis; nenhum pedido salvo foi carregado." };
    }

    function persist(candidate) {
      const error = validateOrders(candidate);
      if (error) return { ok: false, error };
      try {
        storage.set(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, orders: candidate }));
      } catch (storageError) {
        const full = storageError?.name === "QuotaExceededError" || storageError?.code === 22 || storageError?.code === 1014;
        return { ok: false, error: full ? "O armazenamento local está sem espaço para salvar o pedido." : "Não foi possível salvar os pedidos neste navegador." };
      }
      orders = clone(candidate);
      state = { source: "local", persistent: true, message: "" };
      return { ok: true };
    }

    return {
      storageKey: STORAGE_KEY,
      create(draft) {
        const now = new Date();
        const suffix = Math.random().toString(36).slice(2, 7).toUpperCase();
        const number = `PED-${now.toISOString().slice(0, 10).replaceAll("-", "")}-${suffix}`;
        const order = {
          ...clone(draft),
          id: `order-${now.getTime()}-${suffix.toLowerCase()}`,
          number,
          createdAt: now.toISOString(),
          status: "pending",
          paymentMethod: draft.paymentMethod || null,
          confirmationSource: null,
          confirmedAt: null,
          canceledAt: null
        };
        const error = validateOrder(order);
        if (error) return { ok: false, error };
        const result = persist([order, ...orders]);
        return result.ok ? { ok: true, order: clone(order) } : result;
      },
      updatePending(idOrNumber, draft) {
        const index = orders.findIndex((item) => item.id === String(idOrNumber) || item.number === String(idOrNumber));
        if (index < 0) return { ok: false, error: "Pedido pendente não encontrado." };
        if (orders[index].status !== "pending") return { ok: false, error: "Somente um pedido pendente pode ser editado." };
        const next = { ...orders[index], ...clone(draft), id: orders[index].id, number: orders[index].number, createdAt: orders[index].createdAt, status: "pending" };
        const error = validateOrder(next);
        if (error) return { ok: false, error };
        const candidate = clone(orders);
        candidate[index] = next;
        const result = persist(candidate);
        return result.ok ? { ok: true, order: clone(next) } : result;
      },
      get(idOrNumber) {
        const order = orders.find((item) => item.id === String(idOrNumber) || item.number === String(idOrNumber));
        return order ? clone(order) : null;
      },
      list() { return clone([...orders].sort((left, right) => right.createdAt.localeCompare(left.createdAt))); },
      setStatus(idOrNumber, status, metadata = {}) {
        if (!STATUSES.has(status)) return { ok: false, error: "Status de pedido inválido." };
        const index = orders.findIndex((item) => item.id === String(idOrNumber) || item.number === String(idOrNumber));
        if (index < 0) return { ok: false, error: "Pedido não encontrado." };
        const current = orders[index];
        if (current.status === status) return { ok: true, alreadyApplied: true, order: clone(current) };
        const allowed = (current.status === "pending" && ["confirmed", "canceled"].includes(status)) || (current.status === "confirmed" && status === "canceled");
        if (!allowed) return { ok: false, error: `Não é possível alterar pedido ${current.number} de ${current.status} para ${status}.` };
        const next = { ...current, status, ...metadata };
        const candidate = clone(orders);
        candidate[index] = next;
        const result = persist(candidate);
        return result.ok ? { ok: true, order: clone(next) } : result;
      },
      getState() { return clone(state); }
    };
  }

  window.OrderRepository = { storageKey: STORAGE_KEY, create: createRepository, createLocalStorageAdapter, validateOrder };
  window.orderRepository = createRepository(createLocalStorageAdapter());
})();
