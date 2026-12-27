// Local product repository. The storefront uses this interface instead of
// depending directly on localStorage, so the adapter can be replaced later.
(() => {
  const STORAGE_KEY = "product-catalog.v1";
  const STORAGE_VERSION = 1;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function suggestedSku(value) {
    const safe = String(value || "produto").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `SKU-${safe || "PRODUTO"}`;
  }

  function normalizeProducts(products) {
    return (Array.isArray(products) ? products : []).map((source) => {
      const product = clone(source);
      if (typeof product.sku !== "string" || !product.sku.trim()) product.sku = suggestedSku(product.id);
      product.variations = (Array.isArray(product.variations) ? product.variations : []).map((variation, index) => {
        if (isRecord(variation) && Number.isFinite(variation.stock) && variation.stock >= 0 && (!variation.sku || !String(variation.sku).trim())) {
          variation.sku = `${product.sku}-V${index + 1}`;
        }
        return variation;
      });
      return product;
    });
  }

  function validateProduct(product) {
    if (!isRecord(product)) return "Produto inválido.";
    if (typeof product.id !== "string" || !product.id.trim()) return "O identificador do produto é obrigatório.";
    if (typeof product.sku !== "string" || !/^[A-Z0-9][A-Z0-9._-]{1,59}$/i.test(product.sku.trim())) return "Informe um SKU válido, único e com até 60 caracteres.";
    if (typeof product.name !== "string" || !product.name.trim()) return "O nome do produto é obrigatório.";
    if (typeof product.description !== "string") return "A descrição do produto deve ser um texto.";
    if (typeof product.category !== "string" || !product.category.trim()) return "A categoria do produto é obrigatória.";
    if (typeof product.subcategory !== "string") return "A subcategoria do produto deve ser um texto.";
    if (!isRecord(product.price) || !Number.isFinite(product.price.regular) || product.price.regular < 0) {
      return "O preço normal deve ser um número igual ou maior que zero.";
    }
    if (product.price.promotional !== null && product.price.promotional !== undefined &&
        (!Number.isFinite(product.price.promotional) || product.price.promotional < 0 || product.price.promotional >= product.price.regular)) {
      return "O preço promocional deve ser igual ou maior que zero e menor que o preço normal.";
    }
    if (!isRecord(product.image) || typeof product.image.src !== "string" || !product.image.src.trim() || typeof product.image.alt !== "string") {
      return "A imagem deve ter um caminho e um texto alternativo válidos.";
    }
    if (product.stock !== null && product.stock !== undefined && (!Number.isFinite(product.stock) || product.stock < 0)) {
      return "O estoque deve ser nulo ou um número igual ou maior que zero.";
    }
    if (typeof product.saleUnit !== "string" || !product.saleUnit.trim()) return "A unidade de venda é obrigatória.";
    if (!Array.isArray(product.variations)) return "As variações devem ser uma lista.";
    for (const variation of product.variations) {
      if (isRecord(variation) && variation.stock !== undefined && variation.stock !== null) {
        if (!Number.isFinite(variation.stock) || variation.stock < 0) return `O estoque da variação ${variation.sku || "sem SKU"} deve ser igual ou maior que zero.`;
        if (typeof variation.sku !== "string" || !/^[A-Z0-9][A-Z0-9._-]{1,59}$/i.test(variation.sku.trim())) return "Toda variação com estoque independente precisa de um SKU válido.";
      }
      if (isRecord(variation) && variation.sku != null && (typeof variation.sku !== "string" || !variation.sku.trim())) return "O SKU da variação precisa ser um texto válido.";
    }
    if (!isRecord(product.attributes)) return "Os atributos devem ser um objeto.";
    if (product.status !== "active" && product.status !== "inactive") return "O status deve ser active ou inactive.";

    try {
      clone(product.attributes);
      clone(product.variations);
      clone(product);
    } catch (error) {
      return "Os dados do produto precisam ser compatíveis com armazenamento JSON.";
    }
    return "";
  }

  function validateProducts(products) {
    if (!Array.isArray(products)) return "O catálogo salvo precisa ser uma lista de produtos.";
    const ids = new Set();
    const skus = new Map();
    for (const product of products) {
      const error = validateProduct(product);
      if (error) return error;
      if (ids.has(product.id)) return `O identificador ${product.id} está duplicado.`;
      ids.add(product.id);
      const entries = [{ sku: product.sku, label: product.name }, ...product.variations.filter((item) => isRecord(item) && item.sku).map((item, index) => ({ sku: item.sku, label: `${product.name}, variação ${index + 1}` }))];
      for (const entry of entries) {
        const normalizedSku = entry.sku.trim().toLocaleUpperCase("pt-BR");
        if (skus.has(normalizedSku)) return `O SKU ${entry.sku} está duplicado em ${skus.get(normalizedSku)} e ${entry.label}.`;
        skus.set(normalizedSku, entry.label);
      }
    }
    return "";
  }

  function createLocalStorageAdapter() {
    return {
      get(key) {
        return window.localStorage.getItem(key);
      },
      set(key, value) {
        window.localStorage.setItem(key, value);
      },
      remove(key) {
        window.localStorage.removeItem(key);
      }
    };
  }

  function createRepository(defaultCatalog, adapter) {
    const defaults = normalizeProducts(defaultCatalog?.products);
    const defaultsError = validateProducts(defaults);
    const storage = adapter || createLocalStorageAdapter();
    let products = defaultsError ? [] : clone(defaults);
    let state = { source: defaultsError ? "invalid-defaults" : "defaults", persistent: false, message: defaultsError || "" };

    function readSavedProducts() {
      try {
        const raw = storage.get(STORAGE_KEY);
        if (raw === null || raw === undefined || raw === "") return;
        const saved = JSON.parse(raw);
        if (!isRecord(saved) || saved.version !== STORAGE_VERSION) throw new Error("Versão de catálogo local não reconhecida.");
        const migrated = normalizeProducts(saved.products);
        const error = validateProducts(migrated);
        if (error) throw new Error(error);
        products = clone(migrated);
        state = { source: "local", persistent: true, message: "" };
      } catch (error) {
        products = defaultsError ? [] : clone(defaults);
        state = { source: "defaults-after-invalid-data", persistent: false, message: "Os dados locais do catálogo são inválidos ou indisponíveis; os produtos padrão foram carregados." };
      }
    }

    function persist(candidate) {
      const error = validateProducts(candidate);
      if (error) return { ok: false, error };
      try {
        storage.set(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, products: candidate }));
      } catch (storageError) {
        const quotaExceeded = storageError?.name === "QuotaExceededError" || storageError?.code === 22 || storageError?.code === 1014;
        return {
          ok: false,
          error: quotaExceeded
            ? "O armazenamento local está sem espaço suficiente para salvar o catálogo."
            : "Não foi possível salvar o catálogo neste navegador."
        };
      }
      products = clone(candidate);
      state = { source: "local", persistent: true, message: "" };
      return { ok: true, products: clone(products) };
    }

    function update(id, product) {
      const productId = String(id);
      const index = products.findIndex((item) => item.id === productId);
      if (index < 0) return { ok: false, error: "Produto não encontrado." };
      let candidateProduct;
      try {
        candidateProduct = clone(product);
      } catch (error) {
        return { ok: false, error: "Os dados do produto não podem ser copiados." };
      }
      if (candidateProduct?.id !== productId) return { ok: false, error: "O identificador do produto não pode ser alterado." };
      if (String(candidateProduct.sku || "").toLocaleUpperCase("pt-BR") !== String(products[index].sku || "").toLocaleUpperCase("pt-BR")) {
        return { ok: false, error: "O SKU de um produto cadastrado é permanente para preservar pedidos e movimentações anteriores." };
      }
      const existingVariationSkus = products[index].variations.filter((item) => isRecord(item) && item.sku).map((item) => String(item.sku).toLocaleUpperCase("pt-BR"));
      const candidateVariationSkus = new Set(candidateProduct.variations.filter((item) => isRecord(item) && item.sku).map((item) => String(item.sku).toLocaleUpperCase("pt-BR")));
      if (existingVariationSkus.some((sku) => !candidateVariationSkus.has(sku))) {
        return { ok: false, error: "O SKU de uma variação cadastrada é permanente para preservar pedidos e movimentações anteriores." };
      }
      const validationError = validateProduct(candidateProduct);
      if (validationError) return { ok: false, error: validationError };
      const candidate = clone(products);
      candidate[index] = candidateProduct;
      return persist(candidate);
    }

    readSavedProducts();

    return {
      list() {
        return clone(products);
      },
      get(id) {
        const product = products.find((item) => item.id === String(id));
        return product ? clone(product) : null;
      },
      findBySku(sku) {
        const normalizedSku = String(sku || "").trim().toLocaleUpperCase("pt-BR");
        if (!normalizedSku) return null;
        for (const product of products) {
          if (product.sku.toLocaleUpperCase("pt-BR") === normalizedSku) return { product: clone(product), variation: null };
          const variation = product.variations.find((item) => isRecord(item) && String(item.sku || "").toLocaleUpperCase("pt-BR") === normalizedSku);
          if (variation) return { product: clone(product), variation: clone(variation) };
        }
        return null;
      },
      isSkuAvailable(sku, productId = "", variationIndex = -1) {
        const normalizedSku = String(sku || "").trim().toLocaleUpperCase("pt-BR");
        if (!normalizedSku) return false;
        return !products.some((product) => {
          if (product.sku.toLocaleUpperCase("pt-BR") === normalizedSku) return product.id !== String(productId);
          return product.variations.some((variation, index) => isRecord(variation) && String(variation.sku || "").toLocaleUpperCase("pt-BR") === normalizedSku && (product.id !== String(productId) || index !== variationIndex));
        });
      },
      create(product) {
        let candidate;
        try {
          candidate = normalizeProducts([product])[0];
        } catch (error) {
          return { ok: false, error: "Os dados do produto não podem ser copiados." };
        }
        const validationError = validateProduct(candidate);
        if (validationError) return { ok: false, error: validationError };
        if (products.some((item) => item.id === candidate.id)) return { ok: false, error: "Já existe um produto com este identificador." };
        return persist([...products, candidate]);
      },
      update,
      setStatus(id, status) {
        if (status !== "active" && status !== "inactive") return { ok: false, error: "Status inválido." };
        const product = products.find((item) => item.id === String(id));
        if (!product) return { ok: false, error: "Produto não encontrado." };
        return update(product.id, { ...product, status });
      },
      restoreDefaults() {
        if (defaultsError) return { ok: false, error: "Os produtos padrão são inválidos." };
        try {
          storage.remove(STORAGE_KEY);
        } catch (error) {
          return { ok: false, error: "Não foi possível remover o catálogo salvo neste navegador." };
        }
        products = clone(defaults);
        state = { source: "defaults", persistent: false, message: "" };
        return { ok: true, products: clone(products) };
      },
      getState() {
        return clone(state);
      }
    };
  }

  window.ProductRepository = {
    storageKey: STORAGE_KEY,
    create: createRepository,
    createLocalStorageAdapter
  };
  window.productRepository = createRepository(window.PRODUCT_CATALOG, createLocalStorageAdapter());
})();
