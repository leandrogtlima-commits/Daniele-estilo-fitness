// Inventory state and movement ledger use one versioned storage record.
// This keeps each balance change and its history entry in the same write.
(() => {
  const STORAGE_KEY = "product-inventory.v1";
  const STORAGE_VERSION = 1;
  const MOVEMENT_TYPES = new Set(["entry", "exit", "adjustment"]);

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function createInitialState(products) {
    const items = {};
    (Array.isArray(products) ? products : []).forEach((product) => {
      if (product?.stock !== null && product?.stock !== undefined && Number.isFinite(product.stock) && product.stock >= 0) {
        items[product.id] = { enabled: true, quantity: product.stock, initialized: true };
      }
      (Array.isArray(product?.variations) ? product.variations : []).forEach((variation) => {
        if (variation && typeof variation.sku === "string" && Number.isFinite(variation.stock) && variation.stock >= 0) {
          items[`sku:${variation.sku.toLocaleUpperCase("pt-BR")}`] = { enabled: true, quantity: variation.stock, initialized: true };
        }
      });
    });
    return { items, movements: [], orderActions: {} };
  }

  function validateState(value) {
    if (!isRecord(value) || !isRecord(value.items) || !Array.isArray(value.movements)) return "Estrutura de estoque inválida.";
    if (value.orderActions !== undefined && !isRecord(value.orderActions)) return "Ações de pedido inválidas.";
    for (const action of Object.values(value.orderActions || {})) if (action !== true) return "Ação de pedido inválida.";
    for (const [productId, item] of Object.entries(value.items)) {
      if (!productId || !isRecord(item) || typeof item.enabled !== "boolean" || typeof item.initialized !== "boolean" ||
          !Number.isFinite(item.quantity) || item.quantity < 0) return "Saldo de estoque inválido.";
    }
    const movementIds = new Set();
    const previousByProduct = new Map();
    for (const movement of value.movements) {
      if (!isRecord(movement) || typeof movement.id !== "string" || !movement.id || movementIds.has(movement.id) ||
          typeof movement.productId !== "string" || !movement.productId || !MOVEMENT_TYPES.has(movement.type) ||
          typeof movement.timestamp !== "string" || !Number.isFinite(Date.parse(movement.timestamp)) ||
          !Number.isFinite(movement.quantity) || movement.quantity < 0 ||
          !Number.isFinite(movement.previousBalance) || movement.previousBalance < 0 ||
          !Number.isFinite(movement.resultingBalance) || movement.resultingBalance < 0 ||
          typeof movement.reason !== "string" || !movement.reason.trim()) return "Movimentação de estoque inválida.";
      movementIds.add(movement.id);
      const sequenceKey = typeof movement.stockKey === "string" && movement.stockKey ? movement.stockKey : movement.productId;
      const previousResult = previousByProduct.get(sequenceKey);
      if (previousResult !== undefined && previousResult !== movement.previousBalance) return "O histórico contém saldos fora de sequência.";
      if (movement.type === "entry" && movement.resultingBalance !== movement.previousBalance + movement.quantity) return "Entrada incompatível com o saldo.";
      if (movement.type === "exit" && (movement.quantity > movement.previousBalance || movement.resultingBalance !== movement.previousBalance - movement.quantity)) return "Saída incompatível com o saldo.";
      if (movement.type === "adjustment" && movement.quantity !== Math.abs(movement.resultingBalance - movement.previousBalance)) return "Ajuste incompatível com o saldo.";
      previousByProduct.set(sequenceKey, movement.resultingBalance);
    }
    for (const [stockKey, balance] of previousByProduct) {
      if (value.items[stockKey] && value.items[stockKey].quantity !== balance) return "O saldo atual não corresponde ao último movimento.";
    }
    try { clone(value); } catch (error) { return "O estoque precisa ser compatível com armazenamento JSON."; }
    return "";
  }

  function createLocalStorageAdapter() {
    return {
      get(key) { return window.localStorage.getItem(key); },
      set(key, value) { window.localStorage.setItem(key, value); }
    };
  }

  function createRepository(productRepository, adapter) {
    const storage = adapter || createLocalStorageAdapter();
    const products = productRepository?.list?.() || [];
    let state = createInitialState(products);
    let source = "defaults";
    let storageError = "";

    try {
      const raw = storage.get(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (!isRecord(saved) || saved.version !== STORAGE_VERSION) throw new Error("Versão de estoque não reconhecida.");
        const validationError = validateState(saved.data);
        if (validationError) throw new Error(validationError);
        state = clone({ ...saved.data, orderActions: isRecord(saved.data.orderActions) ? saved.data.orderActions : {} });
        source = "local";
      }
    } catch (error) {
      state = createInitialState(products);
      source = "defaults-after-invalid-data";
      storageError = "Os dados locais de estoque são inválidos ou indisponíveis; o estado inicial foi carregado.";
    }

    function persist(candidate) {
      const validationError = validateState(candidate);
      if (validationError) return { ok: false, error: validationError };
      try {
        storage.set(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, data: candidate }));
      } catch (error) {
        const quotaExceeded = error?.name === "QuotaExceededError" || error?.code === 22 || error?.code === 1014;
        return {
          ok: false,
          error: quotaExceeded
            ? "O armazenamento local está sem espaço para salvar o saldo e o histórico."
            : "Não foi possível salvar o estoque neste navegador."
        };
      }
      state = clone(candidate);
      source = "local";
      storageError = "";
      return { ok: true };
    }

    function createMovement(productId, type, quantity, previousBalance, resultingBalance, reason, metadata = {}) {
      return {
        id: `movement-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        productId,
        timestamp: new Date().toISOString(),
        type,
        quantity,
        previousBalance,
        resultingBalance,
        reason: reason.trim(),
        ...metadata
      };
    }

    function getItem(productId) {
      const item = state.items[String(productId)];
      return item ? clone(item) : { enabled: false, quantity: 0, initialized: false };
    }

    function resolveIdentity(value) {
      const id = String(value);
      if (id.startsWith("sku:")) {
        const sku = id.slice(4);
        const match = productRepository?.findBySku?.(sku);
        if (!match?.variation) return null;
        return { key: `sku:${String(match.variation.sku).toLocaleUpperCase("pt-BR")}`, productId: match.product.id, sku: match.variation.sku, variationId: match.variation.id || "", variation: match.variation };
      }
      const product = productRepository?.get?.(id);
      return product ? { key: id, productId: product.id, sku: product.sku, variationId: "", variation: null, product } : null;
    }

    return {
      storageKey: STORAGE_KEY,
      get(productOrKey) {
        const identity = resolveIdentity(productOrKey);
        const seedStock = identity?.variation?.stock ?? identity?.product?.stock;
        if (identity && !state.items[identity.key] && Number.isFinite(seedStock) && seedStock >= 0) {
          return { enabled: true, quantity: seedStock, initialized: true };
        }
        return getItem(identity?.key || productOrKey);
      },
      list() {
        const productIds = new Set([...products.map((product) => String(product.id)), ...Object.keys(state.items)]);
        return [...productIds].map((productId) => ({ productId, ...getItem(productId) }));
      },
      setTracking(productId, enabled, quantity, reason = "") {
        const identity = resolveIdentity(productId);
        if (!identity) return { ok: false, error: "Produto ou variação não encontrado." };
        if (typeof enabled !== "boolean") return { ok: false, error: "Estado do controle de estoque inválido." };
        const candidate = clone(state);
        const seedStock = identity.variation?.stock ?? identity.product?.stock;
        const current = candidate.items[identity.key] || (Number.isFinite(seedStock) && seedStock >= 0
          ? { enabled: true, quantity: seedStock, initialized: true }
          : { enabled: false, quantity: 0, initialized: false });
        if (!enabled) {
          candidate.items[identity.key] = { ...current, enabled: false };
          return persist(candidate);
        }
        if (!Number.isFinite(quantity) || quantity < 0) return { ok: false, error: "Informe uma quantidade inicial igual ou maior que zero." };
        const nextQuantity = Number(quantity);
        const needsMovement = !current.initialized || nextQuantity !== current.quantity;
        if (needsMovement && !String(reason).trim()) return { ok: false, error: "Informe o motivo do saldo inicial ou ajuste." };
        if (needsMovement) {
          candidate.movements.push(createMovement(identity.productId, "adjustment", Math.abs(nextQuantity - current.quantity), current.quantity, nextQuantity, String(reason), { sku: identity.sku, variationId: identity.variationId, stockKey: identity.key }));
        }
        candidate.items[identity.key] = { enabled: true, quantity: nextQuantity, initialized: true };
        return persist(candidate);
      },
      recordMovement(productId, type, quantity, reason) {
        const identity = resolveIdentity(productId);
        if (!identity) return { ok: false, error: "Produto ou variação não encontrado." };
        if (!MOVEMENT_TYPES.has(type)) return { ok: false, error: "Tipo de movimentação inválido." };
        if (!String(reason || "").trim()) return { ok: false, error: "Informe o motivo da movimentação." };
        const seedStock = identity.variation?.stock ?? identity.product?.stock;
        const current = state.items[identity.key] || (Number.isFinite(seedStock) && seedStock >= 0
          ? { enabled: true, quantity: seedStock, initialized: true }
          : null);
        if (!current?.enabled) return { ok: false, error: "Ative o controle de estoque para registrar movimentações." };
        if (!Number.isFinite(quantity) || quantity < 0) return { ok: false, error: "A quantidade deve ser igual ou maior que zero." };
        const movedQuantity = Number(quantity);
        const previousBalance = current.quantity;
        let resultingBalance;
        let movementQuantity;
        if (type === "entry") {
          if (movedQuantity <= 0) return { ok: false, error: "A entrada deve ser maior que zero." };
          movementQuantity = movedQuantity;
          resultingBalance = previousBalance + movedQuantity;
        } else if (type === "exit") {
          if (movedQuantity <= 0) return { ok: false, error: "A saída deve ser maior que zero." };
          if (movedQuantity > previousBalance) return { ok: false, error: "A saída não pode superar o saldo disponível." };
          movementQuantity = movedQuantity;
          resultingBalance = previousBalance - movedQuantity;
        } else {
          resultingBalance = movedQuantity;
          movementQuantity = Math.abs(resultingBalance - previousBalance);
          if (movementQuantity === 0) return { ok: false, error: "O saldo informado já é o saldo atual." };
        }
        const candidate = clone(state);
        candidate.items[identity.key] = { ...current, quantity: resultingBalance, initialized: true };
        candidate.movements.push(createMovement(identity.productId, type, movementQuantity, previousBalance, resultingBalance, String(reason), { sku: identity.sku, variationId: identity.variationId, stockKey: identity.key }));
        return persist(candidate);
      },
      movements(filters = {}) {
        const productId = filters.productId ? String(filters.productId) : "";
        const type = filters.type || "";
        return clone(state.movements
          .filter((movement) => (!productId || movement.productId === productId) && (!type || movement.type === type))
          .sort((left, right) => right.timestamp.localeCompare(left.timestamp)));
      },
      getForLine(line) {
        const match = productRepository?.findBySku?.(line?.sku);
        if (!match) return { enabled: false, quantity: 0, initialized: false };
        if (match.variation) {
          const key = `sku:${String(match.variation.sku).toLocaleUpperCase("pt-BR")}`;
          if (state.items[key]) return getItem(key);
          if (Number.isFinite(match.variation.stock) && match.variation.stock >= 0) return { enabled: true, quantity: match.variation.stock, initialized: true };
          return { enabled: false, quantity: 0, initialized: false };
        }
        if (!state.items[match.product.id] && Number.isFinite(match.product.stock) && match.product.stock >= 0) return { enabled: true, quantity: match.product.stock, initialized: true };
        return getItem(match.product.id);
      },
      applyOrder(order, action) {
        if (!order || typeof order.id !== "string" || typeof order.number !== "string" || !Array.isArray(order.items)) return { ok: false, error: "Pedido inválido para movimentação de estoque." };
        if (action !== "sale" && action !== "return") return { ok: false, error: "Ação de estoque inválida." };
        const actionKey = `${order.id}:${action}`;
        if (state.orderActions?.[actionKey]) return { ok: true, alreadyApplied: true };

        const stockLines = new Map();
        for (const line of order.items) {
          if (!line || typeof line.sku !== "string" || !Number.isFinite(line.quantity) || line.quantity <= 0) return { ok: false, error: "O pedido contém um produto ou quantidade inválida." };
          const match = productRepository?.findBySku?.(line.sku);
          if (!match || match.product.id !== line.productId) return { ok: false, error: `O SKU ${line.sku} não corresponde mais ao cadastro atual.` };
          const variationSku = match.variation?.sku ? String(match.variation.sku).toLocaleUpperCase("pt-BR") : "";
          const key = match.variation ? `sku:${variationSku}` : match.product.id;
          let current = state.items[key];
          if (!current && match.variation && Number.isFinite(match.variation.stock) && match.variation.stock >= 0) {
            current = { enabled: true, quantity: match.variation.stock, initialized: true };
          }
          const saleWasDeducted = action === "return" && state.movements.some((movement) => movement.orderId === order.number && movement.orderAction === "sale" && (movement.stockKey || movement.productId) === key);
          if (!current?.enabled && !saleWasDeducted) continue;
          if (!current) current = { enabled: true, quantity: 0, initialized: false };
          const entry = stockLines.get(key) || { key, productId: match.product.id, sku: line.sku, variationId: match.variation?.id || "", quantity: 0, item: current, productName: match.product.name };
          entry.quantity += line.quantity;
          stockLines.set(key, entry);
        }

        if (action === "sale") {
          for (const entry of stockLines.values()) {
            if (entry.quantity > entry.item.quantity) return { ok: false, error: `Estoque insuficiente para ${entry.productName} (${entry.sku}). Disponível: ${entry.item.quantity}.` };
          }
        }

        const candidate = clone(state);
        candidate.orderActions ||= {};
        for (const entry of stockLines.values()) {
          const previousBalance = entry.item.quantity;
          const resultingBalance = action === "sale" ? previousBalance - entry.quantity : previousBalance + entry.quantity;
          candidate.items[entry.key] = { ...entry.item, quantity: resultingBalance, initialized: true };
          candidate.movements.push(createMovement(
            entry.productId,
            action === "sale" ? "exit" : "entry",
            entry.quantity,
            previousBalance,
            resultingBalance,
            action === "sale" ? `Venda confirmada · pedido ${order.number}` : `Devolução por cancelamento · pedido ${order.number}`,
            { sku: entry.sku, variationId: entry.variationId, stockKey: entry.key, orderId: order.number, orderAction: action }
          ));
        }
        candidate.orderActions[actionKey] = true;
        const result = persist(candidate);
        return result.ok ? { ...result, alreadyApplied: false } : result;
      },
      hasOrderAction(orderId, action) {
        return Boolean(state.orderActions?.[`${String(orderId)}:${action}`]);
      },
      getState() {
        return { source, persistent: source === "local", message: storageError };
      }
    };
  }

  window.InventoryRepository = {
    storageKey: STORAGE_KEY,
    create: createRepository,
    createLocalStorageAdapter
  };
  window.inventoryRepository = createRepository(window.productRepository, createLocalStorageAdapter());
})();
