const cart = [];
let storeConfig = window.StoreSettingsRepository.load();
const catalogConfig = window.PRODUCT_CATALOG;
let catalogProducts = window.productRepository
  ? window.productRepository.list()
  : (Array.isArray(catalogConfig?.products) ? catalogConfig.products : []);

function getProductPrice(product) {
  const promotional = Number(product.price?.promotional);
  return product.price?.promotional != null && Number.isFinite(promotional) && promotional >= 0 && promotional < Number(product.price?.regular || 0)
    ? promotional
    : Number(product.price?.regular || 0);
}

function getProductStock(product) {
  const productId = typeof product === "object" ? product?.id : product;
  const inventory = window.inventoryRepository?.get(productId);
  return inventory ? (inventory.enabled ? inventory.quantity : null) : (product?.stock ?? null);
}

function findProductVariation(product, selection) {
  const variations = Array.isArray(product?.variations) ? product.variations : [];
  if (!variations.length || !selection) return null;
  if (selection.sku) return variations.find((item) => String(item.sku || "").toLocaleUpperCase("pt-BR") === String(selection.sku).toLocaleUpperCase("pt-BR")) || null;
  if (selection.id != null) return variations.find((item) => String(item.id || "") === String(selection.id)) || null;
  const size = selection.size ?? selection.tamanho;
  const color = selection.color ?? selection.cor;
  if (size == null && color == null) return null;
  return variations.find((item) =>
    (size == null || String(item.size ?? item.tamanho ?? "") === String(size)) &&
    (color == null || String(item.color ?? item.cor ?? "") === String(color))
  ) || null;
}

function getProductLineStock(product, selection = null) {
  const variation = findProductVariation(product, selection);
  if (variation?.sku && variation.stock != null) {
    const inventory = window.inventoryRepository?.getForLine({ sku: variation.sku });
    return inventory ? (inventory.enabled ? inventory.quantity : null) : variation.stock;
  }
  return getProductStock(product);
}

function productHasIndependentVariationStock(product) {
  return Array.isArray(product?.variations) && product.variations.some((variation) => variation && variation.sku && variation.stock != null);
}

function isVariationSelectable(product, variation) {
  if (variation?.available !== true && !(variation?.available == null && variation?.sku && variation.stock != null)) return false;
  const stock = getProductLineStock(product, variation);
  if (stock == null) return true;
  const sku = variation?.sku || product?.sku;
  const quantityInCart = cart.filter((item) => item.id === product.id && item.sku === sku).reduce((total, item) => total + item.quantity, 0);
  return Number(stock) > quantityInCart;
}

function getGenericCardVariation(card, product) {
  const select = card.querySelector(".product-variant-select");
  if (!select) return null;
  return product.variations[Number(select.value)] || null;
}

function renderIndependentVariationSelect(product, label = "Variação") {
  if (!productHasIndependentVariationStock(product)) return "";
  const options = product.variations.map((variation, index) => {
    const description = [variation.size ?? variation.tamanho, variation.color ?? variation.cor, variation.flavor ?? variation.sabor, variation.weight ?? variation.peso, variation.type].filter((value) => value != null && value !== "").join(" / ") || `Variação ${index + 1}`;
    const stock = getProductLineStock(product, variation);
    const unavailable = stock != null && Number(stock) <= 0;
    return `<option value="${index}" ${unavailable ? "disabled" : ""}>${escapeHtml(description)}${unavailable ? " · Esgotado" : ""}</option>`;
  }).join("");
  return `<label class="product-variant-label">${label}<select class="product-variant-select">${options}</select></label>`;
}

function updateGenericCardAvailability(card, product) {
  const button = card.querySelector(".add-button");
  const imageValid = card.dataset.imageValid === "true";
  const variation = getGenericCardVariation(card, product);
  const stock = variation ? getProductLineStock(product, variation) : getProductStock(product);
  const lineSku = variation?.sku || product.sku;
  const quantityInCart = cart.filter((item) => item.id === product.id && item.sku === lineSku).reduce((total, item) => total + item.quantity, 0);
  const unavailable = stock != null && Number(stock) <= quantityInCart;
  const selectable = imageValid && hasUniqueProductId(product.id) && product.status === "active" && !unavailable;
  button.disabled = !selectable;
  button.innerHTML = selectable
    ? 'Adicionar ao carrinho <span aria-hidden="true">+</span>'
    : unavailable ? 'Esgotado <span aria-hidden="true">+</span>'
      : !imageValid ? `${card.dataset.imageValid === "false" ? "Imagem indisponível" : "Verificando imagem…"} <span aria-hidden="true">+</span>`
        : 'Produto indisponível <span aria-hidden="true">+</span>';
}

function reloadLocalRepositories() {
  window.productRepository = window.ProductRepository.create(
    window.PRODUCT_CATALOG,
    window.ProductRepository.createLocalStorageAdapter()
  );
  window.inventoryRepository = window.InventoryRepository.create(
    window.productRepository,
    window.InventoryRepository.createLocalStorageAdapter()
  );
  window.orderRepository = window.OrderRepository.create(window.OrderRepository.createLocalStorageAdapter());
}

function normalizeCatalogProduct(product) {
  const attributes = product.attributes || {};
  const stock = getProductStock(product);
  const variations = Array.isArray(product.variations) ? product.variations : [];
  const independentlyTracked = variations.filter((variation) => variation?.sku && variation.stock != null);
  const available = (product.status || "active") === "active" && (independentlyTracked.length
    ? independentlyTracked.some((variation) => {
      const variationStock = getProductLineStock(product, variation);
      return variationStock == null || Number(variationStock) > 0;
    })
    : stock == null || Number(stock) > 0);
  return {
    ...attributes,
    id: product.id,
    name: product.name,
    description: product.description || "",
    category: product.category,
    subcategory: product.subcategory || "",
    price: getProductPrice(product),
    regularPrice: Number(product.price?.regular || 0),
    promotionalPrice: product.price?.promotional ?? null,
    imagePath: product.image?.src || "",
    imageAlt: product.image?.alt || product.name,
    stock,
    sku: product.sku,
    saleUnit: product.saleUnit || "unidade",
    variations,
    attributes,
    status: product.status || "active",
    available,
    options: variations
  };
}

function getProductsForCategory(category) {
  return catalogProducts.filter((product) => product.category === category && product.status === "active").map(normalizeCatalogProduct);
}

let footwearProducts = getProductsForCategory("calçados");
const footwearSelections = new Map();
let supplementProducts = getProductsForCategory("suplementos");
let accessoryProducts = getProductsForCategory("acessórios");
const accessorySelections = new Map();
let footwearListenersBound = false;
let supplementListenersBound = false;
let accessoryListenersBound = false;
const cartCount = document.querySelector("#cart-count");
const cartItems = document.querySelector("#cart-items");
const cartTotal = document.querySelector("#cart-total");
const checkoutButton = document.querySelector("#checkout-button");
const orderForm = document.querySelector("#order-form");
const orderMessage = document.querySelector("#order-message");
const orderName = document.querySelector("#order-name");
const orderPhone = document.querySelector("#order-phone");
const orderAddress = document.querySelector("#order-address");
const orderConfirmation = document.querySelector("#order-confirmation");
const orderPhotoList = document.querySelector("#order-photo-list");
const shareMessage = document.querySelector("#share-message");
const shareOrderButton = document.querySelector("#share-order-button");
const openWhatsappButton = document.querySelector("#open-whatsapp-button");
const editOrderButton = document.querySelector("#edit-order-button");
let currentOrderMessage = "";
let currentOrder = null;
let currentOrderItems = [];
let editingCurrentOrder = false;
let orderPreparationGeneration = 0;
let orderPhotoFiles = [];
let dialogOpener = null;
const imageValidationCache = new Map();

function formatPrice(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(value);
}

function applyStoreConfiguration() {
  if (!storeConfig) return;

  const root = document.documentElement;
  const colors = storeConfig.colors || {};
  const colorVariables = {
    primary: "--store-primary",
    secondary: "--store-secondary",
    text: "--ink",
    muted: "--muted",
    background: "--paper",
    surface: "--white",
    border: "--line"
  };
  Object.entries(colorVariables).forEach(([key, variable]) => {
    if (colors[key]) root.style.setProperty(variable, colors[key]);
  });

  const name = storeConfig.name || "";
  const nameParts = name.trim().split(/\s+/).filter(Boolean);
  const brandName = nameParts.shift() || name;
  const brandDescriptor = nameParts.join(" ").toUpperCase();
  const logoPath = storeConfig.logo?.imagePath || "";
  document.title = `${name} | ${storeConfig.institutional?.tagline || ""}`.trim();
  document.querySelector("[data-store-description]")?.setAttribute("content", storeConfig.description || "");
  document.querySelectorAll("[data-store-name]").forEach((element) => {
    element.textContent = brandName;
  });
  document.querySelectorAll("[data-store-brand]").forEach((element) => {
    element.setAttribute("aria-label", `${name} - início`);
  });
  document.querySelectorAll("[data-store-logo]").forEach((image) => {
    const brand = image.closest("[data-store-brand]");
    image.hidden = !logoPath;
    if (logoPath) {
      image.src = logoPath;
      image.alt = storeConfig.logo?.alt || name;
    }
    const brandNameElement = brand?.querySelector("[data-store-name]");
    if (brandNameElement) brandNameElement.hidden = Boolean(logoPath);
  });
  document.querySelectorAll("[data-store-descriptor]").forEach((element) => {
    element.textContent = brandDescriptor;
    element.hidden = Boolean(logoPath) || !brandDescriptor;
  });
  document.querySelectorAll("[data-store-tagline]").forEach((element) => {
    element.textContent = storeConfig.institutional?.tagline || "";
  });
  document.querySelectorAll("[data-store-copyright-name]").forEach((element) => {
    element.textContent = name;
  });
  document.querySelectorAll("[data-store-year]").forEach((element) => {
    element.textContent = String(new Date().getFullYear());
  });

  const institutional = storeConfig.institutional || {};
  const textBindings = {
    "[data-store-about-eyebrow]": institutional.aboutEyebrow,
    "[data-store-about-title]": institutional.aboutTitle,
    "[data-store-about-description]": institutional.aboutDescription,
    "[data-store-contact-eyebrow]": institutional.contactEyebrow,
    "[data-store-contact-title]": institutional.contactTitle,
    "[data-store-contact-description]": institutional.contactDescription,
    "[data-store-contact-button]": institutional.contactButton
  };
  Object.entries(textBindings).forEach(([selector, value]) => {
    const element = document.querySelector(selector);
    if (element && value !== undefined) element.textContent = value;
  });

  const phone = String(storeConfig.contact?.whatsapp || "").replace(/\D/g, "");
  const contactLink = document.querySelector("[data-store-whatsapp-link]");
  if (contactLink) contactLink.hidden = !phone;
  if (contactLink && phone) {
    contactLink.href = `https://wa.me/${phone}?text=${encodeURIComponent(`Olá! Vim pelo site da ${name}.`)}`;
  }
  renderStoreContactDetails();
}

function renderStoreContactDetails() {
  const container = document.querySelector("[data-store-details]");
  if (!container) return;
  container.replaceChildren();
  const entries = [
    ["E-mail", storeConfig.contact?.email, (value) => `mailto:${value}`],
    ["Instagram", storeConfig.social?.instagram],
    ["Facebook", storeConfig.social?.facebook],
    ["TikTok", storeConfig.social?.tiktok],
    ["YouTube", storeConfig.social?.youtube]
  ];
  entries.forEach(([label, value, makeHref]) => {
    if (!String(value || "").trim()) return;
    if (!makeHref) {
      try {
        if (!["http:", "https:"].includes(new URL(value).protocol)) return;
      } catch (error) {
        return;
      }
    }
    const link = document.createElement("a");
    link.textContent = label;
    link.href = makeHref ? makeHref(value) : value;
    if (!makeHref) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    container.append(link);
  });
  const delivery = storeConfig.delivery || {};
  [
    ["Regiões atendidas", delivery.regions],
    ["Valores de entrega", delivery.values],
    ["Entrega", delivery.information]
  ].forEach(([label, value]) => {
    if (!String(value || "").trim()) return;
    const paragraph = document.createElement("p");
    const title = document.createElement("strong");
    title.textContent = `${label}: `;
    paragraph.append(title, document.createTextNode(value));
    container.append(paragraph);
  });
  container.hidden = container.childElementCount === 0;
}

function sameVariation(left, right) {
  return JSON.stringify(left || null) === JSON.stringify(right || null);
}

function formatVariation(variation) {
  if (!variation) return "";
  const labels = catalogConfig?.segment?.attributeLabels || {};
  return Object.entries(variation)
    .filter(([key, value]) => key !== "available" && key !== "sizeLabel" && value != null && value !== "")
    .map(([key, value]) => {
      const defaultLabel = key === "size" ? variation.sizeLabel || "Tamanho" : key === "color" ? "Cor" : key;
      const label = labels[key] || defaultLabel.replace(/([A-Z])/g, " $1").replace(/^./, (character) => character.toUpperCase());
      return `${label} ${Array.isArray(value) ? value.join(", ") : String(value)}`;
    })
    .join(" · ");
}

function getOrderMetadata(item) {
  const variationSize = item.variation?.size || item.size || "";
  const variationColor = item.variation?.color || item.color || "";
  const metadataByCategory = {
    "calçados": [
      item.brand ? `Marca: ${item.brand}` : "",
      variationSize ? `Numeração: ${variationSize}` : "",
      variationColor ? `Cor: ${variationColor}` : ""
    ],
    "suplementos": [
      item.brand ? `Marca: ${item.brand}` : "",
      item.type ? `Tipo: ${item.type}` : "",
      item.weight ? `Peso: ${item.weight}` : "",
      item.flavor ? `Sabor: ${item.flavor}` : ""
    ],
    "acessórios": [
      item.brand ? `Marca: ${item.brand}` : "",
      item.type ? `Tipo: ${item.type}` : "",
      item.material ? `Material: ${item.material}` : "",
      variationColor ? `Cor: ${variationColor}` : "",
      variationSize ? `Tamanho: ${variationSize}` : ""
    ]
  };
  const metadata = metadataByCategory[item.category] || [
    variationSize ? `Tamanho: ${variationSize}` : "",
    variationColor ? `Cor: ${variationColor}` : ""
  ];
  const handledAttributes = new Set(["size", "color", "brand", "type", "weight", "flavor", "material"]);
  const segmentLabels = catalogConfig?.segment?.attributeLabels || {};
  const flexibleMetadata = Object.entries(item.attributes || {})
    .filter(([key, value]) => !handledAttributes.has(key) && value != null && value !== "" && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => {
      const label = segmentLabels[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, (character) => character.toUpperCase());
      const displayValue = Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value);
      return `${label}: ${displayValue}`;
    });
  const unitMetadata = item.saleUnit && item.saleUnit !== "unidade" ? [`Unidade: ${item.saleUnit}`] : [];
  return [...metadata, ...flexibleMetadata, ...unitMetadata].filter((value) => value.trim() !== "").join(" · ");
}

function getRegisteredProductIds() {
  return catalogProducts.map((product) => product.id).filter((id) => id != null && String(id).trim() !== "").map(String);
}

function hasUniqueProductId(productId) {
  if (productId == null || String(productId).trim() === "") return false;
  return getRegisteredProductIds().filter((id) => id === String(productId)).length === 1;
}

function validateProductImage(source) {
  if (typeof source !== "string" || source.trim() === "") return Promise.resolve(false);
  let imageUrl;
  try {
    imageUrl = new URL(source, document.baseURI).href;
  } catch (error) {
    return Promise.resolve(false);
  }
  if (imageValidationCache.has(imageUrl)) return imageValidationCache.get(imageUrl);

  const validation = new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0);
    image.onerror = () => resolve(false);
    image.src = imageUrl;
    if (image.complete) resolve(image.naturalWidth > 0 && image.naturalHeight > 0);
  });
  imageValidationCache.set(imageUrl, validation);
  return validation;
}

function showImageFallback(container, label = "Imagem indisponível") {
  const image = container?.querySelector("img");
  if (!image) {
    const placeholder = container?.querySelector(".supplement-image-placeholder, .accessory-image-placeholder");
    if (placeholder) {
      placeholder.setAttribute("role", "img");
      placeholder.setAttribute("aria-label", label);
      placeholder.textContent = label;
    }
    return;
  }
  const fallback = document.createElement("div");
  fallback.className = "product-image-fallback";
  fallback.setAttribute("role", "img");
  fallback.setAttribute("aria-label", label);
  fallback.textContent = label;
  image.replaceWith(fallback);
}

async function preflightProductImage(card, source) {
  card.dataset.imageValid = "checking";
  const valid = await validateProductImage(source);
  if (!card.isConnected) return false;
  card.dataset.imageValid = String(valid);
  if (!valid) showImageFallback(card.querySelector(".product-image, .supplement-product-image, .accessory-product-image"));
  return valid;
}

async function prepareClothingCards() {
  const cards = Array.from(document.querySelectorAll("#colecao .product-card[data-product-id]"));
  await Promise.all(cards.map(async (card) => {
    const button = card.querySelector(".add-button");
    const image = card.querySelector(".product-image img");
    const product = catalogProducts.find((item) => String(item.id) === card.dataset.productId);
    const variation = product ? getGenericCardVariation(card, product) : null;
    const stock = product ? (variation ? getProductLineStock(product, variation) : getProductStock(product)) : null;
    if (product && product.status === "active" && stock != null && Number(stock) <= 0) {
      card.dataset.imageValid = "checking";
      button.disabled = true;
      button.innerHTML = 'Esgotado <span aria-hidden="true">+</span>';
      return;
    }
    const valid = await preflightProductImage(card, image?.src || "");
    if (!valid) {
      button.disabled = true;
      button.textContent = "Imagem indisponível";
      return;
    }
    if (!hasUniqueProductId(card.dataset.productId)) {
      button.disabled = true;
      button.textContent = "ID de produto inválido";
      return;
    }
    if (!product || product.status !== "active" || (stock != null && Number(stock) <= 0)) {
      button.disabled = true;
      button.innerHTML = stock != null && Number(stock) <= 0
        ? 'Esgotado <span aria-hidden="true">+</span>'
        : 'Produto indisponível <span aria-hidden="true">+</span>';
      return;
    }
    updateGenericCardAvailability(card, product);
  }));
}

function renderClothingCatalog() {
  const grid = document.querySelector("#clothing-grid");
  const mainCategories = new Set(catalogConfig?.segment?.mainCategories || []);
  const dedicatedCategories = new Set(["calçados", "suplementos", "acessórios"]);
  const products = catalogProducts.filter((product) =>
    product.status === "active" && (mainCategories.has(product.category) || !dedicatedCategories.has(product.category))
  );
  grid.innerHTML = products.map((product, index) => {
    const attributes = product.attributes || {};
    const attributeLabels = catalogConfig?.segment?.attributeLabels || {};
    const cardAttributes = catalogConfig?.segment?.cardAttributes || Object.keys(attributes);
    const details = cardAttributes.map((key) => {
      const value = attributes[key];
      if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return "";
      const displayValue = Array.isArray(value) ? value.join(", ") : String(value);
      const formattedValue = `${displayValue.charAt(0).toUpperCase()}${displayValue.slice(1)}`;
      if (catalogConfig?.segment?.id === "fitness" && ["audience", "color"].includes(key)) return formattedValue;
      return `${attributeLabels[key] || key}: ${formattedValue}`;
    }).filter(Boolean).join(" · ");
    const regularPrice = Number(product.price?.regular || 0);
    const salePrice = getProductPrice(product);
    const hasPromotion = salePrice < regularPrice;
    const stock = getProductStock(product);
    const stockUnavailable = stock != null && Number(stock) <= 0;
    const imageClass = product.category === "leggings" ? "product-image-leggings" : product.category === "tops" ? "product-image-top" : product.category === "camisetas" ? "product-image-shirt" : "";
    const controlledVariations = productHasIndependentVariationStock(product);
    const variationOptions = controlledVariations ? product.variations.map((variation, variationIndex) => {
      const label = [variation.size ?? variation.tamanho, variation.color ?? variation.cor, variation.type, variation.measure].filter((value) => value != null && value !== "").join(" / ") || `Variação ${variationIndex + 1}`;
      const variationStock = getProductLineStock(product, variation);
      const out = variationStock != null && Number(variationStock) <= 0;
      return `<option value="${variationIndex}" ${out ? "disabled" : ""}>${escapeHtml(label)}${out ? " · Esgotado" : ""}</option>`;
    }).join("") : "";
    return `
      <article class="product-card" data-product-id="${escapeHtml(product.id)}" data-category="${escapeHtml(product.category)}" data-audience="${escapeHtml(attributes.audience || "")}" data-color="${escapeHtml(attributes.color || "")}" data-description="${escapeHtml(product.description || "")}" data-attributes="${escapeHtml(JSON.stringify(attributes))}" data-variations="${escapeHtml(JSON.stringify(product.variations || []))}" data-status="${escapeHtml(product.status || "active")}">
        <div class="product-image ${imageClass}">
          <img src="${escapeHtml(product.image?.src || "")}" alt="${escapeHtml(product.image?.alt || product.name)}" loading="lazy" decoding="async">
          <span>${String(index + 1).padStart(2, "0")}</span>
        </div>
        <div class="product-info">
          <div><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(details)}</p></div>
          <strong>${hasPromotion ? `<del>${formatPrice(regularPrice)}</del> ` : ""}${formatPrice(salePrice)}</strong>
        </div>
        ${product.description ? `<p class="product-description">${escapeHtml(product.description)}</p>` : ""}
        ${controlledVariations ? `<label class="product-variant-label">Variação<select class="product-variant-select">${variationOptions}</select></label>` : ""}
        <button class="add-button" type="button" data-price="${salePrice}" disabled>${stockUnavailable ? "Esgotado" : "Verificando imagem…"} <span aria-hidden="true">+</span></button>
      </article>
    `;
  }).join("");
}

async function addToCart(product, variation = null, sourceButton = null) {
  reloadLocalRepositories();
  catalogProducts = window.productRepository.list();
  if (!hasUniqueProductId(product.id)) {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = "ID de produto inválido";
    }
    return false;
  }

  const currentProduct = window.productRepository.get(product.id);
  if (!currentProduct || currentProduct.status !== "active") {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = "Produto indisponível";
    }
    return false;
  }
  const currentVariation = findProductVariation(currentProduct, variation);
  const currentLineSku = currentVariation?.sku || currentProduct.sku;
  const currentStock = getProductLineStock(currentProduct, variation);
  const existingProduct = cart.find((item) => item.id === product.id && (currentVariation?.sku ? item.sku === currentLineSku : sameVariation(item.variation, variation)));
  if (currentStock != null && (existingProduct?.quantity || 0) >= Number(currentStock)) {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = "Esgotado";
    }
    return false;
  }

  const normalizedProduct = normalizeCatalogProduct(currentProduct);
  normalizedProduct.imageUrl = normalizedProduct.imagePath ? new URL(normalizedProduct.imagePath, document.baseURI).href : "";
  if (sourceButton) sourceButton.disabled = true;
  const imageValid = await validateProductImage(normalizedProduct.imageUrl);
  if (!imageValid) {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = "Imagem indisponível";
    }
    return false;
  }

  reloadLocalRepositories();
  const latestProduct = window.productRepository.get(product.id);
  const latestVariation = findProductVariation(latestProduct, variation);
  const latestStock = latestProduct ? getProductLineStock(latestProduct, variation) : null;
  if (!latestProduct || latestProduct.status !== "active" || (latestStock != null && (existingProduct?.quantity || 0) >= Number(latestStock))) {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = latestProduct?.status === "active" ? "Esgotado" : "Produto indisponível";
    }
    return false;
  }
  const latestNormalized = normalizeCatalogProduct(latestProduct);
  const cartVariation = variation && typeof variation === "object"
    ? Object.fromEntries(Object.entries(variation).filter(([key]) => !["id", "sku", "stock", "available", "inventoryId", "variationId"].includes(key)))
    : variation;
  latestNormalized.productSku = latestProduct.sku;
  latestNormalized.sku = latestVariation?.sku || latestProduct.sku;
  latestNormalized.variationId = latestVariation?.id || "";
  latestNormalized.stock = latestStock;
  latestNormalized.imageUrl = latestNormalized.imagePath ? new URL(latestNormalized.imagePath, document.baseURI).href : "";
  if (latestNormalized.imageUrl !== normalizedProduct.imageUrl && !await validateProductImage(latestNormalized.imageUrl)) {
    if (sourceButton) {
      sourceButton.disabled = true;
      sourceButton.textContent = "Imagem indisponível";
    }
    return false;
  }

  if (existingProduct) {
    if (Number(existingProduct.price) !== latestNormalized.price) existingProduct.catalogPriceChanged = true;
    Object.assign(existingProduct, latestNormalized);
    existingProduct.variation = cartVariation;
    existingProduct.quantity += 1;
  } else {
    cart.push({ ...latestNormalized, variation: cartVariation, quantity: 1 });
  }
  renderCart();
  if (sourceButton) {
    const lineSku = latestVariation?.sku || latestProduct.sku;
    const quantityInCart = cart.filter((item) => item.id === product.id && item.sku === lineSku).reduce((total, item) => total + item.quantity, 0);
    sourceButton.disabled = latestStock != null && quantityInCart >= Number(latestStock);
    if (sourceButton.disabled) sourceButton.textContent = "Esgotado";
  }
  return true;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function getFootwearVariationOptions(product) {
  const options = Array.isArray(product.options) ? product.options : [];
  return {
    sizes: [...new Set(options.map((option) => option.size).filter((value) => value != null && value !== "").map(String))],
    colors: [...new Set(options.map((option) => option.color).filter((value) => value != null && value !== "").map(String))]
  };
}

function isFootwearOptionAvailable(product, size, color) {
  if (product.options.length === 0) return product.available === true;
  return product.options.some((option) =>
    (!size || String(option.size || "") === String(size)) &&
    (!color || String(option.color || "") === String(color)) &&
    isVariationSelectable(product, option)
  );
}

function renderFootwearCard(product, index) {
  const { sizes, colors } = getFootwearVariationOptions(product);
  const usesGenericVariations = productHasIndependentVariationStock(product) && sizes.length === 0 && colors.length === 0;
  const sizeButtons = sizes.map((size) => `
    <button class="shoe-option" type="button" data-shoe-size="${escapeHtml(size)}" aria-pressed="false">${escapeHtml(size)}</button>
  `).join("");
  const colorButtons = colors.map((color) => `
    <button class="shoe-option" type="button" data-shoe-color="${escapeHtml(color)}" aria-pressed="false">${escapeHtml(color)}</button>
  `).join("");

  return `
    <article class="product-card footwear-product-card" data-footwear-product-id="${escapeHtml(product.id)}">
      <div class="product-image">
        <img src="${escapeHtml(product.imagePath)}" alt="${escapeHtml(product.imageAlt || product.name)}" loading="lazy" decoding="async">
        <span>${String(index + 1).padStart(2, "0")}</span>
      </div>
      <div class="product-info">
        <div><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.brand)} · ${escapeHtml(product.audience)}</p></div>
        <strong>${formatPrice(product.price)}</strong>
      </div>
      <p class="shoe-description">${escapeHtml(product.description || "")}</p>
      <div class="shoe-options">
        <div class="shoe-option-group">
          <p class="shoe-option-title">Numeração</p>
          <div class="shoe-option-list">${sizeButtons || '<span class="shoe-unavailable-note">Sem numerações cadastradas</span>'}</div>
        </div>
        <div class="shoe-option-group">
          <p class="shoe-option-title">Cor</p>
          <div class="shoe-option-list">${colorButtons || '<span class="shoe-unavailable-note">Sem cores cadastradas</span>'}</div>
        </div>
        <p class="shoe-unavailable-note">Opções indisponíveis aparecem desativadas.</p>
      </div>
      ${usesGenericVariations ? renderIndependentVariationSelect(product) : ""}
      <button class="add-button shoe-add-button" type="button" disabled>Selecione numeração e cor <span aria-hidden="true">+</span></button>
    </article>
  `;
}

function updateFootwearCardOptions(card, product) {
  const selection = footwearSelections.get(product.id) || { size: "", color: "" };
  footwearSelections.set(product.id, selection);
  const { sizes, colors } = getFootwearVariationOptions(product);
  card.querySelectorAll("[data-shoe-size]").forEach((button) => {
    const size = button.dataset.shoeSize;
    const available = product.options.some((option) =>
      String(option.size) === size && (!selection.color || String(option.color) === selection.color) && isVariationSelectable(product, option)
    );
    button.disabled = !available;
    button.textContent = available ? size : `${size} · Indisponível`;
    button.setAttribute("aria-pressed", String(selection.size === size));
  });
  card.querySelectorAll("[data-shoe-color]").forEach((button) => {
    const color = button.dataset.shoeColor;
    const available = product.options.some((option) =>
      String(option.color) === color && (!selection.size || String(option.size) === selection.size) && isVariationSelectable(product, option)
    );
    button.disabled = !available;
    button.textContent = available ? color : `${color} · Indisponível`;
    button.setAttribute("aria-pressed", String(selection.color === color));
  });

  const addButton = card.querySelector(".shoe-add-button");
  const imageValid = card.dataset.imageValid === "true";
  const idValid = hasUniqueProductId(product.id);
  const genericVariation = getGenericCardVariation(card, product);
  const selectionComplete = (!sizes.length || selection.size) && (!colors.length || selection.color);
  const selectedOptionAvailable = Boolean(imageValid && idValid && (genericVariation ? isVariationSelectable(product, genericVariation) : product.available === true && selectionComplete && isFootwearOptionAvailable(product, selection.size, selection.color)));
  addButton.disabled = !selectedOptionAvailable;
  addButton.innerHTML = selectedOptionAvailable
    ? 'Adicionar ao carrinho <span aria-hidden="true">+</span>'
    : !imageValid
      ? `${card.dataset.imageValid === "false" ? "Imagem indisponível" : "Verificando imagem…"} <span aria-hidden="true">+</span>`
      : !idValid ? 'ID de produto inválido <span aria-hidden="true">+</span>'
      : 'Selecione numeração e cor <span aria-hidden="true">+</span>';
  if (!selectedOptionAvailable && imageValid && idValid && product.available !== true) addButton.textContent = "Esgotado";
  if (!selectedOptionAvailable && imageValid && idValid && product.available === true && (sizes.length || colors.length)) {
    const requiredOptions = [sizes.length && "tamanho", colors.length && "cor"].filter(Boolean).join(" e ");
    addButton.textContent = `Selecione ${requiredOptions}`;
  }
  if (!selectedOptionAvailable && imageValid && idValid && product.available !== true) addButton.textContent = "Sem estoque";
  if (!selectedOptionAvailable && imageValid && idValid && genericVariation && getProductLineStock(product, genericVariation) === 0) addButton.textContent = "Esgotado";
}

function renderFootwearCatalog() {
  const grid = document.querySelector("#footwear-grid");
  const emptyMessage = document.querySelector("#footwear-empty");
  const filters = {
    audience: document.querySelector("#footwear-audience"),
    size: document.querySelector("#footwear-size"),
    brand: document.querySelector("#footwear-brand"),
    color: document.querySelector("#footwear-color"),
    maxPrice: document.querySelector("#footwear-max-price")
  };

  if (footwearProducts.length === 0) {
    Object.values(filters).forEach((filter) => { filter.disabled = true; });
    grid.hidden = true;
    emptyMessage.hidden = false;
    return;
  }

  function fillFilter(select, values, defaultLabel) {
    select.innerHTML = `<option value="">${defaultLabel}</option>${values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}`;
    select.disabled = false;
  }

  const allSizes = footwearProducts.flatMap((product) => getFootwearVariationOptions(product).sizes);
  const allColors = footwearProducts.flatMap((product) => getFootwearVariationOptions(product).colors);
  fillFilter(filters.audience, [...new Set(footwearProducts.map((product) => product.audience))], "Todos");
  fillFilter(filters.size, [...new Set(allSizes)], "Todas");
  fillFilter(filters.brand, [...new Set(footwearProducts.map((product) => product.brand))], "Todas");
  fillFilter(filters.color, [...new Set(allColors)], "Todas");
  filters.maxPrice.disabled = false;

  function renderFilteredProducts() {
    const maxPrice = filters.maxPrice.value === "" ? Infinity : Number(filters.maxPrice.value);
    const visibleProducts = footwearProducts.filter((product) => {
      const matchesFilters = product.audience === filters.audience.value || !filters.audience.value;
      const matchesBrand = product.brand === filters.brand.value || !filters.brand.value;
      const matchesPrice = Number(product.price) <= maxPrice;
      const matchesVariation = (filters.size.value || filters.color.value)
        ? product.options.some((option) =>
          (!filters.size.value || String(option.size) === filters.size.value) &&
          (!filters.color.value || String(option.color) === filters.color.value)
        )
        : true;
      return matchesFilters && matchesBrand && matchesPrice && matchesVariation;
    });

    grid.innerHTML = visibleProducts.map(renderFootwearCard).join("");
    grid.querySelectorAll(".footwear-product-card").forEach((card) => {
      const product = visibleProducts.find((item) => item.id === card.dataset.footwearProductId);
      if (product) {
        updateFootwearCardOptions(card, product);
        preflightProductImage(card, product.imagePath).then(() => updateFootwearCardOptions(card, product));
      }
    });
    grid.hidden = visibleProducts.length === 0;
    emptyMessage.hidden = visibleProducts.length > 0;
    if (visibleProducts.length === 0) {
      emptyMessage.textContent = "Nenhum calçado corresponde aos filtros selecionados.";
    } else {
      emptyMessage.textContent = "Nosso catálogo de calçados está chegando. Assim que os produtos estiverem disponíveis, você poderá explorar as opções e filtrar sua busca.";
    }
  }

  if (!footwearListenersBound) {
    Object.values(filters).forEach((filter) => filter.addEventListener("input", renderFilteredProducts));
    Object.values(filters).forEach((filter) => filter.addEventListener("change", renderFilteredProducts));

    grid.addEventListener("click", (event) => {
    const card = event.target.closest(".footwear-product-card");
    if (!card) return;
    const product = footwearProducts.find((item) => item.id === card.dataset.footwearProductId);
    if (!product) return;

    const sizeButton = event.target.closest("[data-shoe-size]");
    const colorButton = event.target.closest("[data-shoe-color]");
    if (sizeButton || colorButton) {
      const selection = { ...(footwearSelections.get(product.id) || { size: "", color: "" }) };
      if (sizeButton) selection.size = sizeButton.dataset.shoeSize;
      if (colorButton) selection.color = colorButton.dataset.shoeColor;
      if (selection.size && selection.color && !isFootwearOptionAvailable(product, selection.size, selection.color)) {
        if (sizeButton) selection.color = "";
        if (colorButton) selection.size = "";
      }
      footwearSelections.set(product.id, selection);
      updateFootwearCardOptions(card, product);
      return;
    }

    if (event.target.closest(".shoe-add-button")) {
      const selection = footwearSelections.get(product.id);
      if (!selection || !isFootwearOptionAvailable(product, selection.size, selection.color)) return;
      addToCart({
        id: product.id,
        name: product.name,
        price: Number(product.price),
        category: "calçados",
        brand: product.brand,
        audience: product.audience,
        color: selection.color,
        description: product.description || "",
        sizes: getFootwearVariationOptions(product).sizes,
        variations: product.options,
        attributes: product.attributes,
        stock: product.stock,
        saleUnit: product.saleUnit,
        status: "active",
        imageUrl: new URL(product.imagePath, document.baseURI).href,
        imagePath: product.imagePath
      }, getGenericCardVariation(card, product) || ((getFootwearVariationOptions(product).sizes.length || getFootwearVariationOptions(product).colors.length) ? { size: selection.size, color: selection.color, sizeLabel: "Tamanho" } : null), event.target.closest(".shoe-add-button"));
    }
    });
    grid.addEventListener("change", (event) => {
      if (!event.target.closest(".product-variant-select")) return;
      const card = event.target.closest(".footwear-product-card");
      const product = footwearProducts.find((item) => item.id === card?.dataset.footwearProductId);
      if (product) updateFootwearCardOptions(card, product);
    });
    footwearListenersBound = true;
  }

  renderFilteredProducts();
}

function renderSupplementCard(product, index) {
  const nutritionFacts = Array.isArray(product.nutritionFacts)
    ? product.nutritionFacts.filter((fact) => fact?.label && fact?.value != null && fact.value !== "")
    : [];
  const ingredients = Array.isArray(product.ingredients)
    ? product.ingredients.filter(Boolean).join(", ")
    : String(product.ingredients || "");
  const details = [
    nutritionFacts.length ? `<div><h4>Informações nutricionais</h4><ul>${nutritionFacts.map((fact) => `<li>${escapeHtml(fact.label)}: ${escapeHtml(fact.value)}</li>`).join("")}</ul></div>` : "",
    ingredients ? `<div><h4>Ingredientes</h4><p>${escapeHtml(ingredients)}</p></div>` : ""
  ].filter(Boolean).join("");
  const metadata = [product.type, product.weight, product.flavor].filter(Boolean).map(escapeHtml);
  const image = product.imagePath
    ? `<img src="${escapeHtml(product.imagePath)}" alt="${escapeHtml(product.imageAlt || product.name)}" loading="lazy" decoding="async">`
    : '<div class="supplement-image-placeholder">Imagem do produto</div>';

  return `
    <article class="product-card supplement-product-card" data-supplement-product-id="${escapeHtml(product.id)}">
      <div class="supplement-product-image">${image}<span>${String(index + 1).padStart(2, "0")}</span></div>
      <div class="product-info">
        <div><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.brand)}</p></div>
        <strong>${formatPrice(product.price)}</strong>
      </div>
      <p class="supplement-meta">${metadata.join(" · ")}</p>
      ${product.description ? `<p class="supplement-meta">${escapeHtml(product.description)}</p>` : ""}
      <p class="supplement-availability is-pending">Verificando imagem…</p>
      ${details ? `<div class="supplement-details">${details}</div>` : ""}
      ${renderIndependentVariationSelect(product)}
      <button class="add-button supplement-add-button" type="button" disabled>Verificando imagem… <span aria-hidden="true">+</span></button>
    </article>
  `;
}

function updateSupplementCardAvailability(card, product) {
  const imageValid = card.dataset.imageValid === "true";
  const idValid = hasUniqueProductId(product.id);
  const selectedVariation = getGenericCardVariation(card, product);
  const available = imageValid && idValid && (selectedVariation ? isVariationSelectable(product, selectedVariation) : product.available === true);
  const status = card.querySelector(".supplement-availability");
  const button = card.querySelector(".supplement-add-button");
  status.classList.toggle("is-pending", card.dataset.imageValid === "checking");
  status.classList.toggle("is-unavailable", !available && card.dataset.imageValid !== "checking");
  status.textContent = card.dataset.imageValid === "checking"
    ? "Verificando imagem…"
    : !imageValid ? "Imagem indisponível" : !idValid ? "Cadastro com ID duplicado" : available ? "Disponível" : selectedVariation && getProductLineStock(product, selectedVariation) === 0 || !selectedVariation && getProductStock(product) === 0 ? "Esgotado" : "Indisponível";
  button.disabled = !available;
  button.innerHTML = available
    ? 'Adicionar ao carrinho <span aria-hidden="true">+</span>'
    : `${card.dataset.imageValid === "checking" ? "Verificando imagem…" : !imageValid ? "Imagem indisponível" : !idValid ? "ID de produto inválido" : selectedVariation && getProductLineStock(product, selectedVariation) === 0 || !selectedVariation && getProductStock(product) === 0 ? "Esgotado" : "Produto indisponível"} <span aria-hidden="true">+</span>`;
}

function renderSupplementCatalog() {
  const grid = document.querySelector("#supplement-grid");
  const emptyMessage = document.querySelector("#supplement-empty");
  const filters = {
    brand: document.querySelector("#supplement-brand"),
    type: document.querySelector("#supplement-type"),
    flavor: document.querySelector("#supplement-flavor"),
    maxPrice: document.querySelector("#supplement-max-price")
  };

  if (supplementProducts.length === 0) {
    Object.values(filters).forEach((filter) => { filter.disabled = true; });
    grid.hidden = true;
    emptyMessage.hidden = false;
    return;
  }

  function fillFilter(select, values, defaultLabel) {
    const availableValues = [...new Set(values.filter((value) => value != null && value !== "").map(String))];
    select.innerHTML = `<option value="">${defaultLabel}</option>${availableValues.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}`;
    select.disabled = false;
  }

  fillFilter(filters.brand, supplementProducts.map((product) => product.brand), "Todas");
  fillFilter(filters.type, supplementProducts.map((product) => product.type), "Todos");
  fillFilter(filters.flavor, supplementProducts.map((product) => product.flavor), "Todos");
  filters.maxPrice.disabled = false;

  function renderFilteredProducts() {
    const maxPrice = filters.maxPrice.value === "" ? Infinity : Number(filters.maxPrice.value);
    const visibleProducts = supplementProducts.filter((product) =>
      (!filters.brand.value || String(product.brand) === filters.brand.value) &&
      (!filters.type.value || String(product.type) === filters.type.value) &&
      (!filters.flavor.value || String(product.flavor) === filters.flavor.value) &&
      Number(product.price) <= maxPrice
    );

    grid.innerHTML = visibleProducts.map(renderSupplementCard).join("");
    grid.querySelectorAll(".supplement-product-card").forEach((card) => {
      const product = visibleProducts.find((item) => item.id === card.dataset.supplementProductId);
      if (product) {
        preflightProductImage(card, product.imagePath).then(() => updateSupplementCardAvailability(card, product));
      }
    });
    grid.hidden = visibleProducts.length === 0;
    emptyMessage.hidden = visibleProducts.length > 0;
    emptyMessage.textContent = visibleProducts.length
      ? "Nosso catálogo de suplementos está chegando. Em breve, você poderá consultar os produtos e suas informações."
      : "Nenhum suplemento corresponde aos filtros selecionados.";
  }

  if (!supplementListenersBound) {
    Object.values(filters).forEach((filter) => filter.addEventListener("input", renderFilteredProducts));
    Object.values(filters).forEach((filter) => filter.addEventListener("change", renderFilteredProducts));

    grid.addEventListener("click", (event) => {
    if (!event.target.closest(".supplement-add-button")) return;
    const card = event.target.closest(".supplement-product-card");
    const product = supplementProducts.find((item) => item.id === card?.dataset.supplementProductId);
    if (!product || product.available !== true || card.dataset.imageValid !== "true") return;

    addToCart({
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: 1,
      category: "suplementos",
      brand: product.brand,
      type: product.type,
      weight: product.weight,
      flavor: product.flavor,
      description: product.description || "",
      available: product.available,
      attributes: product.attributes,
      stock: product.stock,
      saleUnit: product.saleUnit,
      nutritionFacts: product.nutritionFacts || [],
      ingredients: product.ingredients || "",
      imageUrl: product.imagePath ? new URL(product.imagePath, document.baseURI).href : "",
      imagePath: product.imagePath || ""
    }, getGenericCardVariation(card, product), event.target.closest(".supplement-add-button"));
    });
    grid.addEventListener("change", (event) => {
      if (!event.target.closest(".product-variant-select")) return;
      const card = event.target.closest(".supplement-product-card");
      const product = supplementProducts.find((item) => item.id === card?.dataset.supplementProductId);
      if (product) updateSupplementCardAvailability(card, product);
    });
    supplementListenersBound = true;
  }

  renderFilteredProducts();
}

function getAccessoryVariants(product) {
  return Array.isArray(product.variations) ? product.variations : [];
}

function getAccessoryValues(product, field) {
  const source = field === "color" && product.color ? [product.color] : [];
  const values = [...source, ...getAccessoryVariants(product).map((variant) => variant[field])];
  return [...new Set(values.filter((value) => value != null && value !== "").map(String))];
}

function isAccessorySelectionAvailable(product, selection) {
  if (product.available !== true) return false;
  const variants = getAccessoryVariants(product);
  if (variants.length === 0) return true;
  return variants.some((variant) =>
    (!variant.size || String(variant.size) === selection.size) &&
    (!variant.color || String(variant.color) === selection.color) &&
    isVariationSelectable(product, variant)
  );
}

function renderAccessoryCard(product, index) {
  const variants = getAccessoryVariants(product);
  const usesGenericVariations = productHasIndependentVariationStock(product) && variants.every((variant) => !variant.size && !variant.color && !variant.tamanho && !variant.cor);
  const sizes = [...new Set(variants.map((variant) => variant.size).filter((value) => value != null && value !== "").map(String))];
  const colors = [...new Set(variants.map((variant) => variant.color).filter((value) => value != null && value !== "").map(String))];
  const optionGroup = (label, field, values) => values.length ? `
    <div class="accessory-option-group">
      <p class="accessory-option-title">${label}</p>
      <div class="accessory-option-list">${values.map((value) => `<button class="accessory-option" type="button" data-accessory-${field}="${escapeHtml(value)}" aria-pressed="false">${escapeHtml(value)}</button>`).join("")}</div>
    </div>
  ` : "";
  const image = product.imagePath
    ? `<img src="${escapeHtml(product.imagePath)}" alt="${escapeHtml(product.imageAlt || product.name)}" loading="lazy" decoding="async">`
    : '<div class="accessory-image-placeholder">Imagem do produto</div>';
  const productAvailable = product.available === true && (variants.length === 0 || variants.some((variant) => isVariationSelectable(product, variant)));
  const metadata = [
    product.type,
    product.material ? `Material: ${product.material}` : "",
    product.color ? `Cor: ${product.color}` : "",
    product.size ? `Tamanho: ${product.size}` : ""
  ].filter(Boolean).map(escapeHtml);

  return `
    <article class="product-card accessory-product-card" data-accessory-product-id="${escapeHtml(product.id)}">
      <div class="accessory-product-image">${image}<span>${String(index + 1).padStart(2, "0")}</span></div>
      <div class="product-info">
        <div><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.brand)}</p></div>
        <strong>${formatPrice(product.price)}</strong>
      </div>
      ${metadata.length ? `<p class="accessory-meta">${metadata.join(" · ")}</p>` : ""}
      ${product.description ? `<p class="accessory-meta">${escapeHtml(product.description)}</p>` : ""}
      ${usesGenericVariations ? renderIndependentVariationSelect(product) : ""}
      <p class="accessory-availability${productAvailable ? "" : " is-unavailable"}">${productAvailable ? "Disponível" : getProductStock(product) === 0 ? "Esgotado" : "Indisponível"}</p>
      ${variants.length ? `<div class="accessory-options">${optionGroup("Tamanho", "size", sizes)}${optionGroup("Cor", "color", colors)}<p class="accessory-option-note">Variações indisponíveis aparecem desativadas.</p></div>` : ""}
      <button class="add-button accessory-add-button" type="button" ${productAvailable ? "" : "disabled"}>${productAvailable ? "Adicionar ao carrinho" : "Produto indisponível"}<span aria-hidden="true">${productAvailable ? "+" : "–"}</span></button>
    </article>
  `;
}

function updateAccessoryCardOptions(card, product) {
  const variants = getAccessoryVariants(product);
  const sizes = [...new Set(variants.map((variant) => variant.size).filter((value) => value != null && value !== "").map(String))];
  const colors = [...new Set(variants.map((variant) => variant.color).filter((value) => value != null && value !== "").map(String))];
  const selection = { ...(accessorySelections.get(product.id) || { size: "", color: "" }) };
  if (sizes.length === 1 && !selection.size) selection.size = sizes[0];
  if (colors.length === 1 && !selection.color) selection.color = colors[0];
  accessorySelections.set(product.id, selection);

  card.querySelectorAll("[data-accessory-size]").forEach((button) => {
    const size = button.dataset.accessorySize;
    const available = variants.some((variant) =>
      String(variant.size) === size && (!selection.color || String(variant.color || "") === selection.color) && isVariationSelectable(product, variant)
    );
    button.disabled = !available;
    button.textContent = available ? size : `${size} · Indisponível`;
    button.setAttribute("aria-pressed", String(selection.size === size));
  });
  card.querySelectorAll("[data-accessory-color]").forEach((button) => {
    const color = button.dataset.accessoryColor;
    const available = variants.some((variant) =>
      String(variant.color) === color && (!selection.size || String(variant.size || "") === selection.size) && isVariationSelectable(product, variant)
    );
    button.disabled = !available;
    button.textContent = available ? color : `${color} · Indisponível`;
    button.setAttribute("aria-pressed", String(selection.color === color));
  });

  const addButton = card.querySelector(".accessory-add-button");
  const imageValid = card.dataset.imageValid === "true";
  const idValid = hasUniqueProductId(product.id);
  const genericVariation = getGenericCardVariation(card, product);
  const productAvailable = genericVariation ? isVariationSelectable(product, genericVariation) : product.available === true && (variants.length === 0 || variants.some((variant) => isVariationSelectable(product, variant)));
  const selected = imageValid && idValid && productAvailable && (genericVariation || variants.length === 0 || isAccessorySelectionAvailable(product, selection));
  const status = card.querySelector(".accessory-availability");
  status.classList.toggle("is-pending", card.dataset.imageValid === "checking");
  status.classList.toggle("is-unavailable", (!imageValid || !idValid || !productAvailable) && card.dataset.imageValid !== "checking");
  status.textContent = card.dataset.imageValid === "checking"
    ? "Verificando imagem…"
    : !imageValid ? "Imagem indisponível" : !idValid ? "Cadastro com ID duplicado" : productAvailable ? "Disponível" : genericVariation && getProductLineStock(product, genericVariation) === 0 || !genericVariation && getProductStock(product) === 0 ? "Esgotado" : "Indisponível";
  addButton.disabled = !selected;
  addButton.innerHTML = selected
    ? 'Adicionar ao carrinho <span aria-hidden="true">+</span>'
    : card.dataset.imageValid === "checking"
      ? 'Verificando imagem… <span aria-hidden="true">+</span>'
      : !imageValid ? 'Imagem indisponível <span aria-hidden="true">+</span>'
        : !idValid ? 'ID de produto inválido <span aria-hidden="true">+</span>'
          : genericVariation && getProductLineStock(product, genericVariation) === 0 || !genericVariation && getProductStock(product) === 0 ? 'Esgotado <span aria-hidden="true">+</span>'
            : 'Selecione uma variação disponível <span aria-hidden="true">+</span>';
}

function renderAccessoryCatalog() {
  const grid = document.querySelector("#accessory-grid");
  const emptyMessage = document.querySelector("#accessory-empty");
  const filters = {
    type: document.querySelector("#accessory-type"),
    brand: document.querySelector("#accessory-brand"),
    color: document.querySelector("#accessory-color"),
    minPrice: document.querySelector("#accessory-min-price"),
    maxPrice: document.querySelector("#accessory-max-price")
  };

  if (accessoryProducts.length === 0) {
    Object.values(filters).forEach((filter) => { filter.disabled = true; });
    grid.hidden = true;
    emptyMessage.hidden = false;
    return;
  }

  function fillFilter(select, values, defaultLabel) {
    const options = [...new Set(values.filter((value) => value != null && value !== "").map(String))];
    select.innerHTML = `<option value="">${defaultLabel}</option>${options.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}`;
    select.disabled = false;
  }

  fillFilter(filters.type, accessoryProducts.map((product) => product.type), "Todos");
  fillFilter(filters.brand, accessoryProducts.map((product) => product.brand), "Todas");
  fillFilter(filters.color, accessoryProducts.flatMap((product) => getAccessoryValues(product, "color")), "Todas");
  filters.minPrice.disabled = false;
  filters.maxPrice.disabled = false;

  function renderFilteredProducts() {
    const minPrice = filters.minPrice.value === "" ? -Infinity : Number(filters.minPrice.value);
    const maxPrice = filters.maxPrice.value === "" ? Infinity : Number(filters.maxPrice.value);
    const visibleProducts = accessoryProducts.filter((product) =>
      (!filters.type.value || String(product.type) === filters.type.value) &&
      (!filters.brand.value || String(product.brand) === filters.brand.value) &&
      (!filters.color.value || getAccessoryValues(product, "color").includes(filters.color.value)) &&
      Number(product.price) >= minPrice && Number(product.price) <= maxPrice
    );

    grid.innerHTML = visibleProducts.map(renderAccessoryCard).join("");
    grid.querySelectorAll(".accessory-product-card").forEach((card) => {
      const product = visibleProducts.find((item) => item.id === card.dataset.accessoryProductId);
      if (product) {
        const imageCheck = preflightProductImage(card, product.imagePath);
        updateAccessoryCardOptions(card, product);
        imageCheck.then(() => updateAccessoryCardOptions(card, product));
      }
    });
    grid.hidden = visibleProducts.length === 0;
    emptyMessage.hidden = visibleProducts.length > 0;
    emptyMessage.textContent = visibleProducts.length
      ? "Nosso catálogo de acessórios está chegando. Assim que os produtos estiverem cadastrados, você poderá conhecer os detalhes e opções."
      : "Nenhum acessório corresponde aos filtros selecionados.";
  }

  if (!accessoryListenersBound) {
    Object.values(filters).forEach((filter) => filter.addEventListener("input", renderFilteredProducts));
    Object.values(filters).forEach((filter) => filter.addEventListener("change", renderFilteredProducts));

    grid.addEventListener("click", (event) => {
    const card = event.target.closest(".accessory-product-card");
    if (!card) return;
    const product = accessoryProducts.find((item) => item.id === card.dataset.accessoryProductId);
    if (!product) return;

    const sizeButton = event.target.closest("[data-accessory-size]");
    const colorButton = event.target.closest("[data-accessory-color]");
    if (sizeButton || colorButton) {
      const selection = { ...(accessorySelections.get(product.id) || { size: "", color: "" }) };
      if (sizeButton) selection.size = sizeButton.dataset.accessorySize;
      if (colorButton) selection.color = colorButton.dataset.accessoryColor;
      accessorySelections.set(product.id, selection);
      updateAccessoryCardOptions(card, product);
      return;
    }

    if (event.target.closest(".accessory-add-button")) {
      const selection = accessorySelections.get(product.id) || { size: "", color: "" };
      if (card.dataset.imageValid !== "true" || !isAccessorySelectionAvailable(product, selection)) return;
      const hasVariants = getAccessoryVariants(product).length > 0;
      addToCart({
        id: product.id,
        name: product.name,
        price: Number(product.price),
        category: "acessórios",
        brand: product.brand,
        type: product.type,
        material: product.material,
        color: selection.color || product.color,
        size: selection.size || product.size,
        description: product.description || "",
        available: product.available,
        attributes: product.attributes,
        stock: product.stock,
        saleUnit: product.saleUnit,
        imageUrl: product.imagePath ? new URL(product.imagePath, document.baseURI).href : "",
        imagePath: product.imagePath || ""
      }, getGenericCardVariation(card, product) || (hasVariants ? { size: selection.size, color: selection.color, sizeLabel: "Tamanho" } : null), event.target.closest(".accessory-add-button"));
    }
    });
    grid.addEventListener("change", (event) => {
      if (!event.target.closest(".product-variant-select")) return;
      const card = event.target.closest(".accessory-product-card");
      const product = accessoryProducts.find((item) => item.id === card?.dataset.accessoryProductId);
      if (product) updateAccessoryCardOptions(card, product);
    });
    accessoryListenersBound = true;
  }

  renderFilteredProducts();
}

function syncCartWithRepository() {
  try {
    reloadLocalRepositories();
    catalogProducts = window.productRepository.list();
  } catch (error) {
    // Keep the current in-memory repository if local storage cannot be read.
  }
  let hasUnavailableProduct = false;
  cart.forEach((item) => {
    const latest = window.productRepository.get(item.id);
    if (!latest || latest.status !== "active") {
      item.catalogUnavailable = true;
      hasUnavailableProduct = true;
      return;
    }
    const latestPrice = getProductPrice(latest);
    if (Number(item.price) !== latestPrice) item.catalogPriceChanged = true;
    const variation = item.variation;
    const quantity = item.quantity;
    const lineSku = item.sku;
    const lineVariation = lineSku && lineSku !== latest.sku ? { sku: lineSku } : variation;
    if (lineSku && lineSku !== latest.sku && !findProductVariation(latest, { sku: lineSku })) {
      item.catalogUnavailable = true;
      hasUnavailableProduct = true;
      return;
    }
    Object.assign(item, normalizeCatalogProduct(latest));
    item.productSku = latest.sku;
    item.sku = lineSku || latest.sku;
    item.stock = getProductLineStock(latest, lineVariation);
    item.variation = variation;
    item.quantity = quantity;
    item.imageUrl = item.imagePath ? new URL(item.imagePath, document.baseURI).href : "";
    item.catalogUnavailable = false;
    item.catalogStockInsufficient = item.stock != null && item.quantity > Number(item.stock);
    if (item.catalogStockInsufficient) hasUnavailableProduct = true;
  });
  renderCart();
  return !hasUnavailableProduct;
}

function refreshCatalogFromRepository() {
  reloadLocalRepositories();
  catalogProducts = window.productRepository.list();
  footwearProducts = getProductsForCategory("calçados");
  supplementProducts = getProductsForCategory("suplementos");
  accessoryProducts = getProductsForCategory("acessórios");
  footwearSelections.clear();
  accessorySelections.clear();
  renderClothingCatalog();
  renderFootwearCatalog();
  renderSupplementCatalog();
  renderAccessoryCatalog();
  prepareClothingCards();
  return syncCartWithRepository();
}

function renderCart({ preservePreparedOrder = false } = {}) {
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  cartCount.textContent = itemCount;
  cartTotal.textContent = formatPrice(total);
  checkoutButton.disabled = itemCount === 0 || cart.some((item) => item.catalogUnavailable || item.catalogStockInsufficient);

  if (cart.length === 0) {
    if (!preservePreparedOrder) {
      orderForm.hidden = true;
      orderConfirmation.hidden = true;
      orderForm.reset();
      orderMessage.textContent = "";
      shareMessage.textContent = "";
      currentOrderMessage = "";
      orderPhotoFiles = [];
    }
    cartItems.innerHTML = '<p class="empty-cart">Seu carrinho ainda está vazio.</p>';
    syncCatalogStockButtons();
    return;
  }

  cartItems.innerHTML = cart.map((item, index) => `
    <div class="cart-item">
      <div>
        <strong>${escapeHtml(item.name)} × ${item.quantity}</strong>
        ${item.variation ? `<p>Variação: ${formatVariation(item.variation)}</p>` : ""}
        ${item.saleUnit && item.saleUnit !== "unidade" ? `<p>Unidade de venda: ${item.saleUnit}</p>` : ""}
        ${item.catalogUnavailable ? '<p class="product-catalog-alert">Este produto foi desativado. Remova-o para continuar.</p>' : item.catalogStockInsufficient ? '<p class="product-catalog-alert">O estoque atual é menor que a quantidade do carrinho. Reduza ou remova este item.</p>' : item.catalogPriceChanged ? '<p class="product-catalog-alert">O preço foi atualizado. Confira o novo valor antes de continuar.</p>' : ""}
        <p>${formatPrice(item.price * item.quantity)}</p>
      </div>
      <div class="cart-item-actions">
        <div class="cart-quantity-control" aria-label="Quantidade de ${escapeHtml(item.name)}">
          <button type="button" data-decrement="${index}" aria-label="Diminuir quantidade de ${escapeHtml(item.name)}" ${item.quantity <= 1 ? "disabled" : ""}>−</button>
          <span aria-live="polite">${item.quantity}</span>
          <button type="button" data-increment="${index}" aria-label="Aumentar quantidade de ${escapeHtml(item.name)}" ${item.stock != null && item.quantity >= Number(item.stock) ? "disabled" : ""}>+</button>
        </div>
        <button class="remove-item" type="button" data-remove="${index}">Remover</button>
      </div>
    </div>
  `).join("");
  syncCatalogStockButtons();
}

function syncCatalogStockButtons() {
  document.querySelectorAll("#clothing-grid .product-card").forEach((card) => {
    if (card.dataset.imageValid !== "true") return;
    const product = catalogProducts.find((item) => String(item.id) === card.dataset.productId);
    if (product) updateGenericCardAvailability(card, product);
  });
  document.querySelectorAll("#footwear-grid .footwear-product-card").forEach((card) => {
    const product = footwearProducts.find((item) => item.id === card.dataset.footwearProductId);
    if (product) updateFootwearCardOptions(card, product);
  });
  document.querySelectorAll("#supplement-grid .supplement-product-card").forEach((card) => {
    const product = supplementProducts.find((item) => item.id === card.dataset.supplementProductId);
    if (product) updateSupplementCardAvailability(card, product);
  });
  document.querySelectorAll("#accessory-grid .accessory-product-card").forEach((card) => {
    const product = accessoryProducts.find((item) => item.id === card.dataset.accessoryProductId);
    if (product) updateAccessoryCardOptions(card, product);
  });
}

function openDialog(id, opener = document.activeElement) {
  const dialog = document.getElementById(id);
  dialogOpener = opener;
  dialog.hidden = false;
  const firstFocusable = getDialogFocusableElements(dialog)[0];
  (firstFocusable || dialog).focus();
}

function closeDialog(id) {
  document.getElementById(id).hidden = true;
  if (dialogOpener?.isConnected) dialogOpener.focus();
  dialogOpener = null;
}

function getDialogFocusableElements(dialog) {
  return Array.from(dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter((element) => !element.closest("[hidden]") && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
}

function setupActiveNavigation() {
  const links = Array.from(document.querySelectorAll('.main-nav a[href^="#"]'));
  const entries = links.map((link) => ({ link, target: document.querySelector(link.getAttribute("href")) })).filter((entry) => entry.target);
  let framePending = false;

  function update() {
    framePending = false;
    const threshold = Math.min(window.innerHeight * 0.35, 300);
    const atPageBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    let active;
    if (atPageBottom) {
      const visibleEntries = entries.filter(({ target }) => {
        const rect = target.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < window.innerHeight;
      });
      active = visibleEntries[visibleEntries.length - 1];
    }
    if (!active && location.hash) {
      const requested = entries.find(({ link }) => link.getAttribute("href") === location.hash);
      if (requested) {
        const top = requested.target.getBoundingClientRect().top;
        if (top >= 0 && top <= threshold) active = requested;
      }
    }
    if (!active) {
      active = entries
        .map((entry) => ({ ...entry, top: entry.target.getBoundingClientRect().top }))
        .filter((entry) => entry.top <= threshold)
        .sort((left, right) => right.top - left.top)[0];
    }
    if (!active) active = entries[0];
    links.forEach((link) => {
      const isCurrent = link === active?.link;
      link.classList.toggle("current", isCurrent);
      if (isCurrent) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }

  function scheduleUpdate() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(update);
  }

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate);
  update();
}

document.querySelector("#cart-open").addEventListener("click", (event) => openDialog("cart-panel", event.currentTarget));
document.querySelector("#login-open").addEventListener("click", (event) => openDialog("login-panel", event.currentTarget));
setupActiveNavigation();

const adminLoginForm = document.querySelector("#admin-login");
const adminRecoveryForm = document.querySelector("#admin-recovery");
const adminRegistrationForm = document.querySelector("#admin-registration");
const adminSettingsForm = document.querySelector("#admin-store-settings");
const adminProductsView = document.querySelector("#admin-products-view");
const adminInventoryView = document.querySelector("#admin-inventory-view");
const adminOrdersView = document.querySelector("#admin-orders-view");

function clearAdminDemoForm(form) {
  form.reset();
  form.querySelectorAll("input").forEach((input) => input.setCustomValidity(""));
  const message = form.querySelector(".login-demo-message");
  message.textContent = "";
  message.classList.remove("is-success");
}

function showAdminView(view) {
  const adminViewOpen = view === "settings" || view === "products" || view === "orders";
  document.querySelector(".login-dialog").classList.toggle("is-settings-open", adminViewOpen);
  document.querySelector("#login-title").textContent = adminViewOpen ? "Painel administrativo" : "Bem-vinda de volta.";
  adminLoginForm.hidden = view !== "login";
  adminRecoveryForm.hidden = view !== "recovery";
  adminRegistrationForm.hidden = view !== "registration";
  adminSettingsForm.hidden = view !== "settings";
  adminProductsView.hidden = view !== "products";
  adminOrdersView.hidden = view !== "orders";
  adminInventoryView.hidden = true;
  if (view === "login") {
    clearAdminDemoForm(adminRecoveryForm);
    clearAdminDemoForm(adminRegistrationForm);
    document.querySelector("#admin-user").focus();
    return;
  }
  if (view === "settings") {
    populateStoreSettings(storeConfig);
    document.querySelector("#settings-store-name").focus();
    return;
  }
  if (view === "products") {
    showProductAdminList();
    renderProductAdminList();
    document.querySelector("#product-search").focus();
    return;
  }
  if (view === "orders") {
    reloadLocalRepositories();
    const storageState = window.orderRepository.getState();
    setOrdersAdminMessage(storageState.message || "");
    renderOrderAdminList();
    document.querySelector("#order-search").focus();
    return;
  }
  const form = view === "recovery" ? adminRecoveryForm : adminRegistrationForm;
  clearAdminDemoForm(form);
  form.querySelector("input")?.focus();
}

const settingsMessage = document.querySelector("#settings-message");
const settingsLogoInput = document.querySelector("#settings-logo");
const settingsPreviewLogo = document.querySelector("#settings-preview-logo");
let settingsLogoPath = "";
let settingsLogoReading = false;

function setSettingsMessage(message, isError = false) {
  settingsMessage.textContent = message;
  settingsMessage.classList.toggle("is-error", isError);
  settingsMessage.classList.toggle("is-success", Boolean(message) && !isError);
}

function updateStoreSettingsPreview() {
  const name = document.querySelector("#settings-store-name").value.trim() || "Nome da loja";
  const primary = document.querySelector("#settings-primary-color").value;
  const secondary = document.querySelector("#settings-secondary-color").value;
  document.querySelector("#settings-preview-name").textContent = name;
  document.querySelector("#settings-preview-primary").style.backgroundColor = primary;
  document.querySelector("#settings-preview-secondary").style.backgroundColor = secondary;
  document.querySelector("#settings-preview-button").style.backgroundColor = primary;
  document.querySelector("#settings-preview-button").style.borderColor = primary;
  document.querySelector("#settings-preview-logo-wrap").style.borderColor = secondary;
  settingsPreviewLogo.hidden = !settingsLogoPath;
  if (settingsLogoPath) settingsPreviewLogo.src = settingsLogoPath;
}

function populateStoreSettings(configuration) {
  const form = adminSettingsForm;
  form.elements.storeName.value = configuration.name || "";
  form.elements.whatsapp.value = configuration.contact?.whatsapp || "";
  form.elements.email.value = configuration.contact?.email || "";
  form.elements.instagram.value = configuration.social?.instagram || "";
  form.elements.facebook.value = configuration.social?.facebook || "";
  form.elements.tiktok.value = configuration.social?.tiktok || "";
  form.elements.youtube.value = configuration.social?.youtube || "";
  form.elements.deliveryRegions.value = configuration.delivery?.regions || "";
  form.elements.deliveryValues.value = configuration.delivery?.values || "";
  form.elements.deliveryInformation.value = configuration.delivery?.information || "";
  form.elements.primaryColor.value = configuration.colors?.primary || "#b86145";
  form.elements.secondaryColor.value = configuration.colors?.secondary || "#666b4b";
  settingsLogoPath = configuration.logo?.imagePath || "";
  settingsLogoReading = false;
  settingsLogoInput.value = "";
  setSettingsMessage("");
  updateStoreSettingsPreview();
}

adminSettingsForm.addEventListener("input", updateStoreSettingsPreview);
settingsLogoInput.addEventListener("change", () => {
  const file = settingsLogoInput.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
    settingsLogoInput.value = "";
    setSettingsMessage("Selecione um arquivo de imagem.", true);
    return;
  }
  if (file.size > 1024 * 1024) {
    settingsLogoInput.value = "";
    setSettingsMessage("O logotipo deve ter no máximo 1 MB.", true);
    return;
  }
  settingsLogoReading = true;
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    settingsLogoReading = false;
    settingsLogoPath = String(reader.result || "");
    setSettingsMessage("");
    updateStoreSettingsPreview();
  });
  reader.addEventListener("error", () => {
    settingsLogoReading = false;
    setSettingsMessage("Não foi possível ler a imagem selecionada.", true);
  });
  reader.readAsDataURL(file);
});

document.querySelector("#settings-logo-clear").addEventListener("click", () => {
  settingsLogoPath = "";
  settingsLogoReading = false;
  settingsLogoInput.value = "";
  setSettingsMessage("");
  updateStoreSettingsPreview();
});

adminSettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (settingsLogoReading) {
    setSettingsMessage("Aguarde o carregamento do logotipo antes de salvar.", true);
    return;
  }
  if (!adminSettingsForm.reportValidity()) return;
  const draft = window.StoreSettingsRepository.clone(storeConfig);
  const values = adminSettingsForm.elements;
  draft.name = values.storeName.value.trim();
  draft.logo = { imagePath: settingsLogoPath, alt: draft.name };
  draft.colors.primary = values.primaryColor.value;
  draft.colors.secondary = values.secondaryColor.value;
  draft.contact.whatsapp = values.whatsapp.value.trim();
  draft.contact.email = values.email.value.trim();
  draft.social = {
    ...draft.social,
    instagram: values.instagram.value.trim(),
    facebook: values.facebook.value.trim(),
    tiktok: values.tiktok.value.trim(),
    youtube: values.youtube.value.trim()
  };
  draft.delivery = {
    ...draft.delivery,
    regions: values.deliveryRegions.value.trim(),
    values: values.deliveryValues.value.trim(),
    information: values.deliveryInformation.value.trim()
  };

  const result = window.StoreSettingsRepository.save(draft);
  if (!result.ok) {
    setSettingsMessage("Não foi possível salvar neste navegador. Verifique o espaço disponível no armazenamento local.", true);
    return;
  }
  storeConfig = result.configuration;
  applyStoreConfiguration();
  populateStoreSettings(storeConfig);
  setSettingsMessage("Alterações salvas neste navegador e aplicadas à vitrine.");
});

document.querySelector("#settings-cancel").addEventListener("click", () => {
  populateStoreSettings(window.StoreSettingsRepository.load());
  setSettingsMessage("Alterações não salvas foram descartadas.");
});

document.querySelector("#settings-reset").addEventListener("click", () => {
  if (!window.confirm("Restaurar as configurações padrão da Daniele Estilo Fitness? As personalizações locais serão removidas.")) return;
  const result = window.StoreSettingsRepository.reset();
  if (!result.ok) {
    setSettingsMessage("Não foi possível restaurar as configurações neste navegador.", true);
    return;
  }
  storeConfig = result.configuration;
  applyStoreConfiguration();
  populateStoreSettings(storeConfig);
  setSettingsMessage("Configurações padrão restauradas e aplicadas à vitrine.");
});

document.querySelector("#settings-exit").addEventListener("click", () => showAdminView("login"));

const productAdminListView = document.querySelector("#product-admin-list-view");
const productAdminForm = document.querySelector("#admin-product-form");
const productAdminMessage = document.querySelector("#product-admin-message");
const productFormMessage = document.querySelector("#product-form-message");
const productImageInput = document.querySelector("#product-image-file");
const productImagePreview = document.querySelector("#product-image-preview");
const productImageEmpty = document.querySelector("#product-image-empty");
const productAttributeList = document.querySelector("#product-attribute-list");
let productImageDraft = "";
let productImageReading = false;
let currentInventoryProductId = "";
let inventoryManagerOriginalState = null;
let currentInventoryStockKey = "";

function setProductAdminMessage(message, isError = false) {
  productAdminMessage.textContent = message;
  productAdminMessage.classList.toggle("is-error", isError);
  productAdminMessage.classList.toggle("is-success", Boolean(message) && !isError);
}

function setProductFormMessage(message, isError = false) {
  productFormMessage.textContent = message;
  productFormMessage.classList.toggle("is-error", isError);
  productFormMessage.classList.toggle("is-success", Boolean(message) && !isError);
}

function formatInventoryQuantity(value) {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(Number(value) || 0);
}

function setInventoryMessage(target, message, isError = false) {
  target.textContent = message;
  target.classList.toggle("is-error", isError);
  target.classList.toggle("is-success", Boolean(message) && !isError);
}

function getAdminProductCategories() {
  return [...new Set(window.productRepository.list().map((product) => product.category).filter(Boolean))].sort((left, right) => left.localeCompare(right, "pt-BR"));
}

function renderProductAdminList() {
  const search = document.querySelector("#product-search").value.trim().toLocaleLowerCase("pt-BR");
  const categoryFilter = document.querySelector("#product-category-filter");
  const statusFilter = document.querySelector("#product-status-filter");
  const selectedCategory = categoryFilter.value;
  const categories = getAdminProductCategories();
  categoryFilter.innerHTML = '<option value="">Todas</option>' + categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  categoryFilter.value = categories.includes(selectedCategory) ? selectedCategory : "";
  document.querySelector("#product-category-options").innerHTML = categories.map((category) => `<option value="${escapeHtml(category)}"></option>`).join("");

  const products = window.productRepository.list().filter((product) =>
    (!search || product.name.toLocaleLowerCase("pt-BR").includes(search)) &&
    (!categoryFilter.value || product.category === categoryFilter.value) &&
    (!statusFilter.value || product.status === statusFilter.value)
  );
  const list = document.querySelector("#product-admin-list");
  list.innerHTML = products.length ? products.map((product) => {
    const price = getProductPrice(product);
    const regularPrice = Number(product.price.regular);
    const inventory = window.inventoryRepository.get(product.id);
    const stockSummary = inventory.enabled
      ? `Estoque: ${formatInventoryQuantity(inventory.quantity)} ${product.saleUnit || "unidade"}`
      : "Sem controle de estoque";
    return `
      <article class="product-admin-card" data-product-admin-id="${escapeHtml(product.id)}">
        <img class="product-admin-thumb" src="${escapeHtml(product.image.src)}" alt="${escapeHtml(product.image.alt || product.name)}" loading="lazy">
        <div class="product-admin-card-info">
          <strong>${escapeHtml(product.name)}</strong>
          <span>SKU: ${escapeHtml(product.sku)}</span>
          <span>${escapeHtml(product.category)}${product.subcategory ? ` / ${escapeHtml(product.subcategory)}` : ""}</span>
          <span>${price < regularPrice ? `<del>${formatPrice(regularPrice)}</del> ` : ""}${formatPrice(price)}</span>
          <span>${escapeHtml(stockSummary)}</span>
        </div>
        <span class="product-admin-status ${product.status === "active" ? "is-active" : "is-inactive"}">${product.status === "active" ? "Ativo" : "Inativo"}</span>
        <div class="product-admin-card-actions">
          <button class="settings-small-button" type="button" data-product-edit="${escapeHtml(product.id)}">Editar</button>
          <button class="settings-small-button" type="button" data-product-inventory="${escapeHtml(product.id)}">Estoque</button>
          <button class="settings-small-button" type="button" data-product-status="${escapeHtml(product.id)}">${product.status === "active" ? "Desativar" : "Ativar"}</button>
        </div>
      </article>
    `;
  }).join("") : '<p class="product-admin-empty">Nenhum produto corresponde aos filtros.</p>';
}

function showProductAdminList(message = "", isError = false) {
  productAdminForm.hidden = true;
  productAdminListView.hidden = false;
  adminInventoryView.hidden = true;
  productImageInput.value = "";
  productImageDraft = "";
  productImageReading = false;
  setProductFormMessage("");
  setProductAdminMessage(message, isError);
  renderProductAdminList();
}

function updateInventoryFormVisibility() {
  const enabledToggle = document.querySelector("#inventory-tracking-enabled");
  const initialFields = document.querySelector("#inventory-initial-fields");
  const movementForm = document.querySelector("#inventory-movement-form");
  initialFields.hidden = !enabledToggle.checked || Boolean(inventoryManagerOriginalState?.enabled);
  const initialQuantity = document.querySelector("#inventory-initial-quantity");
  const initialReason = document.querySelector("#inventory-initial-reason");
  initialQuantity.required = !initialFields.hidden;
  initialReason.required = !initialFields.hidden && (!inventoryManagerOriginalState?.initialized || Number(initialQuantity.value) !== inventoryManagerOriginalState.quantity);
  movementForm.hidden = !inventoryManagerOriginalState?.enabled || !enabledToggle.checked;
}

function renderInventoryHistory() {
  const productFilter = document.querySelector("#inventory-history-product");
  const typeFilter = document.querySelector("#inventory-history-type");
  const selectedProduct = productFilter.value;
  const products = window.productRepository.list();
  productFilter.innerHTML = '<option value="">Todos os produtos</option>' + products.map((product) =>
    `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}${product.status === "inactive" ? " (inativo)" : ""}</option>`
  ).join("");
  productFilter.value = products.some((product) => product.id === selectedProduct) ? selectedProduct : "";
  const labels = { entry: "Entrada", exit: "Saída", adjustment: "Ajuste" };
  const movements = window.inventoryRepository.movements({ productId: productFilter.value, type: typeFilter.value });
  const list = document.querySelector("#inventory-history-list");
  list.innerHTML = movements.length ? movements.map((movement) => {
    const product = window.productRepository.get(movement.productId);
    const date = new Date(movement.timestamp).toLocaleString("pt-BR");
    const resultingProduct = product?.saleUnit && product.saleUnit !== "unidade" ? ` ${escapeHtml(product.saleUnit)}` : "";
    return `
      <article class="inventory-history-entry">
        <div class="inventory-history-entry-heading">
          <strong>${escapeHtml(product?.name || movement.productId)}</strong>
          <span class="inventory-movement-type is-${escapeHtml(movement.type)}">${labels[movement.type]}</span>
        </div>
        <time datetime="${escapeHtml(movement.timestamp)}">${escapeHtml(date)}</time>
        <p>SKU: ${escapeHtml(movement.sku || product?.sku || movement.productId)} · Movimentado: ${formatInventoryQuantity(movement.quantity)}${resultingProduct}</p>
        <p>Saldo: ${formatInventoryQuantity(movement.previousBalance)} → ${formatInventoryQuantity(movement.resultingBalance)}${resultingProduct}</p>
        ${movement.orderId ? `<p>Pedido: ${escapeHtml(movement.orderId)}</p>` : ""}
        <p>Motivo: ${escapeHtml(movement.reason)}</p>
      </article>
    `;
  }).join("") : '<p class="product-admin-empty">Nenhuma movimentação encontrada.</p>';
}

function showProductInventory(productId, selectedStockKey = productId) {
  reloadLocalRepositories();
  catalogProducts = window.productRepository.list();
  const product = window.productRepository.get(productId);
  if (!product) {
    showProductAdminList("Produto não encontrado.", true);
    return;
  }
  currentInventoryProductId = product.id;
  const stockTarget = document.querySelector("#inventory-stock-target");
  const independentVariants = product.variations.filter((variation) => variation?.sku && variation.stock != null);
  document.querySelector("#inventory-stock-target-label").hidden = independentVariants.length === 0;
  stockTarget.innerHTML = `<option value="${escapeHtml(product.id)}">Produto · SKU ${escapeHtml(product.sku)}</option>` + independentVariants.map((variation, index) => {
    const variationName = [variation.size ?? variation.tamanho, variation.color ?? variation.cor].filter((value) => value != null && value !== "").join(" / ") || `Variação ${index + 1}`;
    return `<option value="sku:${escapeHtml(String(variation.sku).toLocaleUpperCase("pt-BR"))}">${escapeHtml(variationName)} · SKU ${escapeHtml(variation.sku)}</option>`;
  }).join("");
  stockTarget.value = selectedStockKey;
  currentInventoryStockKey = stockTarget.value || product.id;
  inventoryManagerOriginalState = window.inventoryRepository.get(currentInventoryStockKey);
  productAdminListView.hidden = true;
  productAdminForm.hidden = true;
  adminInventoryView.hidden = false;
  const selectedSku = currentInventoryStockKey.startsWith("sku:") ? currentInventoryStockKey.slice(4) : product.sku;
  document.querySelector("#inventory-product-name").textContent = `${product.name} · SKU ${selectedSku} · ${product.category}${product.status === "inactive" ? " · Inativo" : ""}`;
  document.querySelector("#inventory-tracking-enabled").checked = inventoryManagerOriginalState.enabled;
  document.querySelector("#inventory-current-balance").textContent = inventoryManagerOriginalState.enabled
    ? `Saldo atual: ${formatInventoryQuantity(inventoryManagerOriginalState.quantity)} ${product.saleUnit || "unidade"}`
    : "O controle está desativado. O produto não terá limite de unidades no carrinho.";
  document.querySelector("#inventory-initial-quantity").value = inventoryManagerOriginalState.quantity;
  document.querySelector("#inventory-initial-reason").value = "";
  document.querySelector("#inventory-movement-quantity").value = "";
  document.querySelector("#inventory-movement-reason").value = "";
  setInventoryMessage(document.querySelector("#inventory-tracking-message"), "");
  setInventoryMessage(document.querySelector("#inventory-movement-message"), "");
  updateInventoryFormVisibility();
  renderInventoryHistory();
  document.querySelector("#inventory-history-product").value = product.id;
  renderInventoryHistory();
  document.querySelector("#inventory-tracking-enabled").focus();
}

function addProductAttributeRow(key = "", value = "") {
  const row = document.createElement("div");
  row.className = "product-attribute-row";
  const keyInput = document.createElement("input");
  keyInput.type = "text";
  keyInput.maxLength = 60;
  keyInput.placeholder = "Nome do atributo";
  keyInput.setAttribute("aria-label", "Nome do atributo");
  keyInput.dataset.attributeKey = "";
  keyInput.value = key;
  const valueInput = document.createElement("input");
  valueInput.type = "text";
  valueInput.maxLength = 300;
  valueInput.placeholder = "Valor";
  valueInput.setAttribute("aria-label", "Valor do atributo");
  valueInput.dataset.attributeValue = "";
  valueInput.value = value;
  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "settings-small-button product-attribute-remove";
  removeButton.textContent = "Remover";
  removeButton.setAttribute("aria-label", key ? `Remover atributo ${key}` : "Remover atributo");
  row.append(keyInput, valueInput, removeButton);
  productAttributeList.append(row);
}

function setProductImagePreview(source, alt = "Prévia da imagem do produto") {
  productImagePreview.hidden = !source;
  productImageEmpty.hidden = Boolean(source);
  if (source) {
    productImagePreview.src = source;
    productImagePreview.alt = alt;
  } else {
    productImagePreview.removeAttribute("src");
  }
}

function openProductEditor(product = null) {
  productAdminListView.hidden = true;
  productAdminForm.hidden = false;
  productAdminForm.reset();
  productAttributeList.replaceChildren();
  productImageInput.value = "";
  productImageReading = false;
  const existing = product ? window.productRepository.get(product.id) : null;
  document.querySelector("#product-form-title").textContent = existing ? "Editar produto" : "Cadastrar produto";
  document.querySelector("#product-form-id").value = existing?.id || "";
  const skuInput = document.querySelector("#product-sku");
  skuInput.value = existing?.sku || `SKU-${Date.now().toString(36).toUpperCase()}`;
  skuInput.readOnly = Boolean(existing);
  document.querySelector("#product-name").value = existing?.name || "";
  document.querySelector("#product-description").value = existing?.description || "";
  document.querySelector("#product-category").value = existing?.category || "";
  document.querySelector("#product-subcategory").value = existing?.subcategory || "";
  document.querySelector("#product-regular-price").value = existing?.price?.regular ?? "";
  document.querySelector("#product-promotional-price").value = existing?.price?.promotional ?? "";
  document.querySelector("#product-sale-unit").value = existing?.saleUnit || "unidade";
  document.querySelector("#product-status").value = existing?.status || "active";
  document.querySelector("#product-image-alt").value = existing?.image?.alt || existing?.name || "";
  document.querySelector("#product-variations").value = JSON.stringify(existing?.variations || [], null, 2);
  productImageDraft = existing?.image?.src || "";
  setProductImagePreview(productImageDraft, existing?.image?.alt || existing?.name || "Prévia da imagem do produto");
  Object.entries(existing?.attributes || {}).forEach(([key, value]) => {
    const displayValue = value !== null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
    addProductAttributeRow(key, displayValue);
  });
  setProductFormMessage("");
  document.querySelector("#product-name").focus();
}

function parseProductAttributes() {
  const attributes = {};
  for (const row of productAttributeList.querySelectorAll(".product-attribute-row")) {
    const key = row.querySelector("[data-attribute-key]").value.trim();
    const rawValue = row.querySelector("[data-attribute-value]").value.trim();
    if (!key && !rawValue) continue;
    if (!key || !rawValue) throw new Error("Preencha o nome e o valor de cada atributo ou remova a linha vazia.");
    if (Object.prototype.hasOwnProperty.call(attributes, key)) throw new Error(`O atributo ${key} aparece mais de uma vez.`);
    let value = rawValue;
    if (rawValue.startsWith("[") || rawValue.startsWith("{")) {
      try { value = JSON.parse(rawValue); } catch (error) { throw new Error(`O valor do atributo ${key} não contém JSON válido.`); }
    }
    attributes[key] = value;
  }
  return attributes;
}

let selectedAdminOrderId = "";
const orderStatusLabels = { pending: "Pendente", confirmed: "Confirmado", canceled: "Cancelado" };

function setOrdersAdminMessage(message, isError = false) {
  const target = document.querySelector("#orders-admin-message");
  target.textContent = message;
  target.classList.toggle("is-error", isError);
  target.classList.toggle("is-success", Boolean(message) && !isError);
}

function renderOrderAdminList() {
  const search = document.querySelector("#order-search").value.trim().toLocaleLowerCase("pt-BR");
  const status = document.querySelector("#order-status-filter").value;
  const from = document.querySelector("#order-date-from").value;
  const to = document.querySelector("#order-date-to").value;
  const filtered = window.orderRepository.list().filter((order) => {
    const date = order.createdAt.slice(0, 10);
    const matchesSearch = !search || `${order.number} ${order.customer.name} ${order.customer.phone}`.toLocaleLowerCase("pt-BR").includes(search);
    return matchesSearch && (!status || order.status === status) && (!from || date >= from) && (!to || date <= to);
  });
  const list = document.querySelector("#order-admin-list");
  list.innerHTML = filtered.length ? filtered.map((order) => `
    <article class="product-admin-card order-admin-card">
      <div class="product-admin-card-info">
        <strong>${escapeHtml(order.number)} · ${escapeHtml(order.customer.name)}</strong>
        <span>${escapeHtml(new Date(order.createdAt).toLocaleString("pt-BR"))} · ${order.items.length} item(ns)</span>
        <span>Total registrado: ${formatPrice(order.total)}</span>
      </div>
      <span class="product-admin-status is-${escapeHtml(order.status)}">${orderStatusLabels[order.status]}</span>
      <div class="product-admin-card-actions"><button class="settings-small-button" type="button" data-order-details="${escapeHtml(order.id)}">Ver detalhes</button></div>
    </article>
  `).join("") : '<p class="product-admin-empty">Nenhum pedido corresponde aos filtros.</p>';
}

function renderOrderAdminDetails(orderId) {
  const order = window.orderRepository.get(orderId);
  const detail = document.querySelector("#order-admin-detail");
  if (!order) {
    detail.hidden = true;
    selectedAdminOrderId = "";
    return;
  }
  selectedAdminOrderId = order.id;
  detail.hidden = false;
  document.querySelector("#order-detail-content").innerHTML = `
    <p class="order-detail-status is-${escapeHtml(order.status)}">${orderStatusLabels[order.status]}</p>
    <p><strong>Número:</strong> ${escapeHtml(order.number)}</p>
    <p><strong>Criado:</strong> ${escapeHtml(new Date(order.createdAt).toLocaleString("pt-BR"))}</p>
    <p><strong>Cliente:</strong> ${escapeHtml(order.customer.name)}</p>
    <p><strong>Telefone:</strong> ${escapeHtml(order.customer.phone)}</p>
    <p><strong>Endereço:</strong> ${escapeHtml(order.customer.address)}</p>
    <div class="order-detail-items">${order.items.map((item) => `
      <article class="order-detail-item">
        <strong>${escapeHtml(item.name)}</strong>
        <span>SKU ${escapeHtml(item.sku)} · ${item.quantity} × ${formatPrice(item.unitPrice)} = ${formatPrice(item.lineTotal)}</span>
        ${item.variation ? `<span>Variação: ${escapeHtml(Object.entries(item.variation).map(([key, value]) => `${key}: ${value}`).join(" · "))}</span>` : ""}
      </article>
    `).join("")}</div>
    <p class="order-detail-total"><strong>Total:</strong> ${formatPrice(order.total)}</p>
    <p><strong>Pagamento:</strong> ${escapeHtml(({ pix: "Pix informado", "credit-card": "Cartão informado", cash: "Dinheiro informado", other: "Outra forma informada" })[order.paymentMethod] || "Não informado")}</p>
    <p><strong>Confirmação:</strong> ${escapeHtml(order.confirmationSource === "admin" ? "Administrador" : order.confirmationSource === "payment-provider" ? "Provedor de pagamento" : "Ainda não confirmado")}</p>
    ${order.confirmedAt ? `<p><strong>Venda confirmada:</strong> ${escapeHtml(new Date(order.confirmedAt).toLocaleString("pt-BR"))}</p>` : ""}
    ${order.canceledAt ? `<p><strong>Cancelado:</strong> ${escapeHtml(new Date(order.canceledAt).toLocaleString("pt-BR"))}</p>` : ""}
  `;
  document.querySelector("#order-payment-method").value = order.paymentMethod || "";
  document.querySelector("#order-confirm-sale").hidden = order.status !== "pending";
  document.querySelector("#order-cancel").hidden = order.status === "canceled";
}

function transitionOrder(action) {
  const order = window.orderRepository.get(selectedAdminOrderId);
  if (!order) return;
  let result;
  if (action === "confirm") {
    if (order.status !== "pending") return;
    const stockResult = window.inventoryRepository.applyOrder(order, "sale");
    if (!stockResult.ok) {
      setOrdersAdminMessage(stockResult.error, true);
      return;
    }
    result = window.orderRepository.setStatus(order.id, "confirmed", {
      confirmationSource: "admin",
      confirmedAt: new Date().toISOString(),
      confirmedBy: "admin-demo",
      paymentMethod: document.querySelector("#order-payment-method").value || null
    });
  } else {
    if (!new Set(["pending", "confirmed"]).has(order.status)) return;
    const wasSaleApplied = window.inventoryRepository.hasOrderAction(order.id, "sale");
    if (order.status === "confirmed" || wasSaleApplied) {
      const stockResult = window.inventoryRepository.applyOrder(order, "return");
      if (!stockResult.ok) {
        setOrdersAdminMessage(stockResult.error, true);
        return;
      }
    }
    result = window.orderRepository.setStatus(order.id, "canceled", {
      canceledAt: new Date().toISOString(),
      canceledBy: "admin-demo",
      paymentMethod: document.querySelector("#order-payment-method").value || order.paymentMethod || null
    });
  }

  if (!result.ok) {
    setOrdersAdminMessage(`${result.error} O estoque, se movimentado, está protegido contra repetição; tente novamente para concluir o status.`, true);
    reloadLocalRepositories();
    renderOrderAdminDetails(order.id);
    return;
  }
  reloadLocalRepositories();
  refreshCatalogFromRepository();
  renderOrderAdminList();
  renderOrderAdminDetails(order.id);
  setOrdersAdminMessage(action === "confirm" ? "Venda confirmada e estoque baixado." : "Pedido cancelado; quando havia venda confirmada, a devolução foi registrada.");
}

document.querySelector("#admin-open-products").addEventListener("click", () => showAdminView("products"));
document.querySelector("#admin-open-orders").addEventListener("click", () => showAdminView("orders"));
document.querySelector("#admin-open-settings").addEventListener("click", () => showAdminView("settings"));
document.querySelector("#products-exit").addEventListener("click", () => showAdminView("login"));
document.querySelector("#product-search").addEventListener("input", renderProductAdminList);
document.querySelector("#product-category-filter").addEventListener("change", renderProductAdminList);
document.querySelector("#product-status-filter").addEventListener("change", renderProductAdminList);
document.querySelector("#product-new-button").addEventListener("click", () => openProductEditor());
document.querySelector("#product-admin-list").addEventListener("click", (event) => {
  const editButton = event.target.closest("[data-product-edit]");
  const inventoryButton = event.target.closest("[data-product-inventory]");
  const statusButton = event.target.closest("[data-product-status]");
  if (editButton) {
    openProductEditor({ id: editButton.dataset.productEdit });
    return;
  }
  if (inventoryButton) {
    showProductInventory(inventoryButton.dataset.productInventory);
    return;
  }
  if (statusButton) {
    const product = window.productRepository.get(statusButton.dataset.productStatus);
    if (!product) return;
    const result = window.productRepository.setStatus(product.id, product.status === "active" ? "inactive" : "active");
    if (!result.ok) {
      setProductAdminMessage(result.error, true);
      return;
    }
    refreshCatalogFromRepository();
    renderProductAdminList();
    setProductAdminMessage(`${product.name} foi ${product.status === "active" ? "desativado" : "ativado"}.`);
  }
});

document.querySelector("#orders-back-settings").addEventListener("click", () => showAdminView("settings"));
document.querySelector("#orders-exit").addEventListener("click", () => showAdminView("login"));
["#order-search", "#order-status-filter", "#order-date-from", "#order-date-to"].forEach((selector) => {
  document.querySelector(selector).addEventListener(selector === "#order-search" ? "input" : "change", renderOrderAdminList);
});
document.querySelector("#order-admin-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-order-details]");
  if (button) renderOrderAdminDetails(button.dataset.orderDetails);
});
document.querySelector("#order-confirm-sale").addEventListener("click", () => transitionOrder("confirm"));
document.querySelector("#order-cancel").addEventListener("click", () => {
  if (window.confirm("Cancelar este pedido? Se a venda já foi confirmada, as quantidades serão devolvidas ao estoque.")) transitionOrder("cancel");
});

document.querySelector("#inventory-back-products").addEventListener("click", () => showProductAdminList());
document.querySelector("#inventory-exit").addEventListener("click", () => showAdminView("login"));
document.querySelector("#inventory-tracking-enabled").addEventListener("change", updateInventoryFormVisibility);
document.querySelector("#inventory-initial-quantity").addEventListener("input", updateInventoryFormVisibility);
document.querySelector("#inventory-history-product").addEventListener("change", renderInventoryHistory);
document.querySelector("#inventory-stock-target").addEventListener("change", () => showProductInventory(currentInventoryProductId, document.querySelector("#inventory-stock-target").value));
document.querySelector("#inventory-history-type").addEventListener("change", renderInventoryHistory);
document.querySelector("#inventory-movement-type").addEventListener("change", () => {
  const isAdjustment = document.querySelector("#inventory-movement-type").value === "adjustment";
  document.querySelector("#inventory-movement-quantity-caption").textContent = isAdjustment ? "Novo saldo" : "Quantidade";
  document.querySelector("#inventory-movement-help").textContent = isAdjustment
    ? "Informe o novo saldo desejado; o histórico registra a diferença em relação ao saldo anterior."
    : "Informe uma quantidade maior que zero.";
});

document.querySelector("#inventory-tracking-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const enabled = document.querySelector("#inventory-tracking-enabled").checked;
  const quantity = Number(document.querySelector("#inventory-initial-quantity").value);
  const reason = document.querySelector("#inventory-initial-reason").value.trim();
  const result = window.inventoryRepository.setTracking(currentInventoryStockKey, enabled, quantity, reason);
  if (!result.ok) {
    setInventoryMessage(document.querySelector("#inventory-tracking-message"), result.error, true);
    return;
  }
  refreshCatalogFromRepository();
  showProductInventory(currentInventoryProductId, currentInventoryStockKey);
  setInventoryMessage(document.querySelector("#inventory-tracking-message"), enabled ? "Controle de estoque salvo." : "Controle de estoque desativado. O saldo e o histórico foram preservados.");
});

document.querySelector("#inventory-movement-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const type = document.querySelector("#inventory-movement-type").value;
  const quantity = Number(document.querySelector("#inventory-movement-quantity").value);
  const reason = document.querySelector("#inventory-movement-reason").value.trim();
  const result = window.inventoryRepository.recordMovement(currentInventoryStockKey, type, quantity, reason);
  if (!result.ok) {
    setInventoryMessage(document.querySelector("#inventory-movement-message"), result.error, true);
    return;
  }
  refreshCatalogFromRepository();
  showProductInventory(currentInventoryProductId, currentInventoryStockKey);
  setInventoryMessage(document.querySelector("#inventory-movement-message"), "Movimentação registrada e saldo atualizado.");
});

document.querySelector("#product-add-attribute").addEventListener("click", () => addProductAttributeRow());
productAttributeList.addEventListener("click", (event) => {
  const removeButton = event.target.closest(".product-attribute-remove");
  if (removeButton) removeButton.closest(".product-attribute-row").remove();
});

productImageInput.addEventListener("change", () => {
  const file = productImageInput.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
    productImageInput.value = "";
    setProductFormMessage("Selecione uma imagem PNG, JPEG, GIF ou WebP.", true);
    return;
  }
  if (file.size > 1024 * 1024) {
    productImageInput.value = "";
    setProductFormMessage("A imagem deve ter no máximo 1 MB.", true);
    return;
  }
  productImageReading = true;
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    productImageReading = false;
    productImageDraft = String(reader.result || "");
    setProductImagePreview(productImageDraft, document.querySelector("#product-image-alt").value || file.name);
    setProductFormMessage("");
  }, { once: true });
  reader.addEventListener("error", () => {
    productImageReading = false;
    setProductFormMessage("Não foi possível ler a imagem selecionada.", true);
  }, { once: true });
  reader.readAsDataURL(file);
});

document.querySelector("#product-form-cancel").addEventListener("click", () => showProductAdminList());
productAdminForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (productImageReading) {
    setProductFormMessage("Aguarde a leitura da imagem antes de salvar.", true);
    return;
  }
  if (!productAdminForm.reportValidity()) return;

  let attributes;
  let variations;
  try {
    attributes = parseProductAttributes();
    variations = JSON.parse(document.querySelector("#product-variations").value.trim() || "[]");
    if (!Array.isArray(variations) || variations.some((variation) => !variation || typeof variation !== "object" || Array.isArray(variation))) {
      throw new Error("As variações devem ser uma lista JSON de objetos.");
    }
  } catch (error) {
    setProductFormMessage(error.message, true);
    return;
  }

  const productId = document.querySelector("#product-form-id").value;
  const existing = productId ? window.productRepository.get(productId) : null;
  const name = document.querySelector("#product-name").value.trim();
  const regularPrice = Number(document.querySelector("#product-regular-price").value);
  const promotionalInput = document.querySelector("#product-promotional-price").value;
  const imageSource = productImageDraft || existing?.image?.src || "";
  const product = {
    ...(existing || {}),
    id: existing?.id || `product-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sku: document.querySelector("#product-sku").value.trim().toUpperCase(),
    name,
    description: document.querySelector("#product-description").value.trim(),
    category: document.querySelector("#product-category").value.trim(),
    subcategory: document.querySelector("#product-subcategory").value.trim(),
    price: { regular: regularPrice, promotional: promotionalInput === "" ? null : Number(promotionalInput) },
    image: { src: imageSource, alt: document.querySelector("#product-image-alt").value.trim() || name },
    stock: existing?.stock ?? null,
    saleUnit: document.querySelector("#product-sale-unit").value.trim(),
    variations,
    attributes,
    status: document.querySelector("#product-status").value
  };
  if (!imageSource) {
    setProductFormMessage("Selecione uma imagem para o produto.", true);
    return;
  }

  const result = existing ? window.productRepository.update(existing.id, product) : window.productRepository.create(product);
  if (!result.ok) {
    const storageMessage = /armazenamento|salvar o catÃ¡logo/i.test(result.error)
      ? `${result.error} Reduza a imagem ou remova personalizaÃ§Ãµes locais sem uso e tente novamente.`
      : result.error;
    setProductFormMessage(storageMessage, true);
    return;
  }
  refreshCatalogFromRepository();
  showProductAdminList(existing ? "Produto atualizado e aplicado Ã  vitrine." : "Produto cadastrado e aplicado Ã  vitrine.");
});

adminLoginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!adminLoginForm.reportValidity()) return;
  document.querySelector("#admin-password").value = "";
  showAdminView("settings");
  setSettingsMessage("Acesso demonstrativo: este painel não valida uma conta administrativa.");
});

document.querySelectorAll("[data-login-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    const selectedType = tab.dataset.loginTab;
    document.querySelectorAll("[data-login-tab]").forEach((item) => {
      const isSelected = item === tab;
      item.classList.toggle("is-active", isSelected);
      item.setAttribute("aria-selected", String(isSelected));
    });
    showAdminView("login");
    document.querySelector("#client-login").hidden = selectedType !== "client";
    adminLoginForm.hidden = selectedType !== "admin";
    const selectedForm = document.querySelector(selectedType === "admin" ? "#admin-login" : "#client-login");
    selectedForm.querySelector("input")?.focus();
  });
});

document.querySelectorAll("[data-admin-view]").forEach((button) => {
  button.addEventListener("click", () => showAdminView(button.dataset.adminView));
});

adminRecoveryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!adminRecoveryForm.reportValidity()) return;
  const message = adminRecoveryForm.querySelector(".login-demo-message");
  message.textContent = "Solicitação demonstrativa concluída. Nenhum e-mail foi enviado e nenhum dado foi armazenado.";
  message.classList.add("is-success");
});

const adminRegistrationPassword = document.querySelector("#admin-registration-password");
const adminRegistrationConfirm = document.querySelector("#admin-registration-confirm");
function validateAdminPasswordMatch() {
  adminRegistrationConfirm.setCustomValidity(
    adminRegistrationConfirm.value && adminRegistrationConfirm.value !== adminRegistrationPassword.value
      ? "As senhas não coincidem."
      : ""
  );
}
adminRegistrationPassword.addEventListener("input", validateAdminPasswordMatch);
adminRegistrationConfirm.addEventListener("input", validateAdminPasswordMatch);

adminRegistrationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  validateAdminPasswordMatch();
  if (!adminRegistrationForm.reportValidity()) return;
  const message = adminRegistrationForm.querySelector(".login-demo-message");
  message.textContent = "Cadastro demonstrativo concluído. Nenhuma conta foi criada e nenhuma senha foi armazenada.";
  message.classList.add("is-success");
  adminRegistrationPassword.value = "";
  adminRegistrationConfirm.value = "";
});

document.querySelectorAll(".login-form:not(#admin-login):not(#admin-recovery):not(#admin-registration)").forEach((form) => {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const message = form.querySelector(".login-demo-message");
    message.textContent = "Interface demonstrativa. Nenhum dado foi enviado ou armazenado.";
  });
});

document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => closeDialog(button.dataset.close));
});

document.querySelectorAll(".overlay").forEach((overlay) => {
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeDialog(overlay.id);
  });
});

document.addEventListener("keydown", (event) => {
  const overlay = document.querySelector(".overlay:not([hidden])");
  if (!overlay) return;
  if (event.key === "Escape") {
    closeDialog(overlay.id);
    return;
  }
  if (event.key !== "Tab") return;

  const dialog = overlay.querySelector('[role="dialog"]');
  const focusable = getDialogFocusableElements(dialog);
  if (focusable.length === 0) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
});

document.querySelector("#clothing-grid").addEventListener("click", (event) => {
  const button = event.target.closest(".add-button");
  if (!button || button.disabled) return;
  const card = button.closest(".product-card");
  const product = catalogProducts.find((item) => String(item.id) === card?.dataset.productId);
  if (!product) return;
  const normalized = normalizeCatalogProduct(product);
  normalized.imageUrl = new URL(normalized.imagePath, document.baseURI).href;
  addToCart(normalized, getGenericCardVariation(card, product), button);
});

document.querySelector("#clothing-grid").addEventListener("change", (event) => {
  const select = event.target.closest(".product-variant-select");
  if (!select) return;
  const card = select.closest(".product-card");
  const product = catalogProducts.find((item) => String(item.id) === card?.dataset.productId);
  if (product) updateGenericCardAvailability(card, product);
});

cartItems.addEventListener("click", (event) => {
  const incrementButton = event.target.closest("[data-increment]");
  const decrementButton = event.target.closest("[data-decrement]");
  const removeButton = event.target.closest("[data-remove]");
  if (!incrementButton && !decrementButton && !removeButton) return;

  if (incrementButton) {
    const item = cart[Number(incrementButton.dataset.increment)];
    if (item.stock == null || item.quantity < Number(item.stock)) item.quantity += 1;
  }
  if (decrementButton) {
    const item = cart[Number(decrementButton.dataset.decrement)];
    if (item.quantity > 1) item.quantity -= 1;
  }
  if (removeButton) cart.splice(Number(removeButton.dataset.remove), 1);
  renderCart();
});

checkoutButton.addEventListener("click", () => {
  if (cart.length === 0) return;
  if (!syncCartWithRepository()) {
    document.querySelector("#cart-message").textContent = cart.some((item) => item.catalogUnavailable)
      ? "Remova os produtos desativados do carrinho para continuar."
      : "Reduza a quantidade dos itens para caber no estoque atual.";
    return;
  }
  if (cart.some((item) => item.catalogPriceChanged)) {
    cart.forEach((item) => { item.catalogPriceChanged = false; });
    renderCart();
    document.querySelector("#cart-message").textContent = "Um preço foi atualizado. Confira o carrinho e clique novamente em Finalizar pedido.";
    return;
  }
  document.querySelector("#cart-message").textContent = "";
  orderMessage.textContent = "";
  orderPreparationGeneration += 1;
  editingCurrentOrder = false;
  orderConfirmation.hidden = true;
  orderForm.hidden = false;
  orderName.focus();
});

[orderName, orderPhone, orderAddress].forEach((field) => {
  field.addEventListener("input", () => field.setCustomValidity(""));
});

function getProductImageShareUrl(imagePath) {
  if (!imagePath || !["http:", "https:"].includes(window.location.protocol) || window.location.origin === "null") return "";
  try {
    const imageUrl = new URL(imagePath, `${window.location.origin}/`);
    return imageUrl.origin === window.location.origin ? imageUrl.href : "";
  } catch (error) {
    return "";
  }
}

function isLocalNetworkOrigin() {
  const hostname = window.location.hostname.toLowerCase();
  return hostname === "localhost" || hostname === "::1" || hostname.endsWith(".local") ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(hostname) || hostname.startsWith("fe80:") || hostname.startsWith("fd");
}

function supportsNativeFileShare(files) {
  if (!files.length || window.isSecureContext !== true || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files });
  } catch (error) {
    return false;
  }
}

orderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (cart.length === 0) return;
  if (!syncCartWithRepository()) {
    orderForm.hidden = true;
    document.querySelector("#cart-message").textContent = cart.some((item) => item.catalogUnavailable)
      ? "Um produto foi desativado. Remova-o do carrinho para preparar o pedido."
      : "O estoque atual não cobre a quantidade do carrinho. Reduza ou remova o item.";
    return;
  }
  if (cart.some((item) => item.catalogPriceChanged)) {
    cart.forEach((item) => { item.catalogPriceChanged = false; });
    orderForm.hidden = true;
    document.querySelector("#cart-message").textContent = "Um preço foi atualizado. Confira o carrinho antes de preparar o pedido.";
    return;
  }
  if (!orderForm.reportValidity()) return;

  const formData = new FormData(orderForm);
  const name = String(formData.get("name") || "").trim();
  const phone = String(formData.get("phone") || "").trim();
  const address = String(formData.get("address") || "").trim();
  const nameParts = name.split(/\s+/).filter(Boolean);
  const phoneDigits = phone.replace(/\D/g, "");

  if (nameParts.length < 2) {
    orderName.setCustomValidity("Informe seu nome e sobrenome.");
    orderName.reportValidity();
    return;
  }
  if (phoneDigits.length < 8 || phoneDigits.length > 15) {
    orderPhone.setCustomValidity("Informe um telefone válido com DDD.");
    orderPhone.reportValidity();
    return;
  }
  if (address.length < 8) {
    orderAddress.setCustomValidity("Informe o endereço completo para entrega.");
    orderAddress.reportValidity();
    return;
  }

  const orderItems = cart.map((item) => ({ ...item }));
  const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const orderDraft = {
    storeName: storeConfig.name,
    customer: { name, phone, address },
    items: orderItems.map((item) => ({
      productId: item.id,
      sku: item.sku || item.productSku,
      name: item.name,
      variation: item.variation || null,
      variationId: item.variationId || "",
      imagePath: item.imagePath || "",
      quantity: item.quantity,
      unitPrice: Number(item.price),
      lineTotal: Number(item.price) * item.quantity
    })),
    total,
    paymentMethod: null
  };
  let savedOrder;
  if (editingCurrentOrder) {
    if (!currentOrder) {
      orderMessage.textContent = "Não foi possível identificar o pedido que está sendo editado.";
      return;
    }
    savedOrder = window.orderRepository.updatePending(currentOrder.id, orderDraft);
  } else {
    savedOrder = window.orderRepository.create(orderDraft);
  }
  if (!savedOrder.ok) {
    orderMessage.textContent = `${savedOrder.error} O pedido não foi aberto no WhatsApp.`;
    return;
  }
  currentOrder = savedOrder.order;
  const preparationGeneration = ++orderPreparationGeneration;
  currentOrderItems = orderItems.map((item) => ({
    ...item,
    variation: item.variation && typeof item.variation === "object" ? { ...item.variation } : item.variation
  }));
  editingCurrentOrder = false;
  const adminOrdersView = document.querySelector("#admin-orders-view");
  if (adminOrdersView && !adminOrdersView.hidden) renderOrderAdminList();
  const products = orderItems.map((item) => {
    const imageUrl = getProductImageShareUrl(item.imagePath);
    return [
      `\u2022 ${item.name} · SKU ${item.sku || item.productSku}`,
      `  Quantidade: ${item.quantity}`,
      ...(getOrderMetadata(item) ? [`  ${getOrderMetadata(item)}`] : []),
      ...(imageUrl ? [`  Foto: ${imageUrl}`] : []),
      `  Pre\u00e7o unit\u00e1rio: ${formatPrice(item.price)}`,
      `  Subtotal: ${formatPrice(item.price * item.quantity)}`
    ].join("\n");
  }).join("\n\n");
  currentOrderMessage = [
    `Olá! Gostaria de fazer o pedido ${currentOrder.number} na ${storeConfig.name}.`,
    "",
    "DADOS DO CLIENTE",
    `Nome: ${name}`,
    `Telefone: ${phone}`,
    `Endereço para entrega: ${address}`,
    "",
    "PRODUTOS",
    products,
    "",
    `Valor total do pedido: ${formatPrice(total)}`
  ].join("\n");
  orderMessage.textContent = "Preparando as fotos dos produtos…";
  orderPhotoList.innerHTML = orderItems.map((item) => `
    <div class="order-photo-item">
      <img src="${item.imageUrl}" alt="${item.name}" loading="lazy">
      <div><strong>${item.name}</strong><a href="${item.imagePath}" download>Baixar foto</a></div>
    </div>
  `).join("");
  orderPhotoList.querySelectorAll(".order-photo-item img").forEach((image) => {
    image.addEventListener("error", () => showImageFallback(image.closest(".order-photo-item")));
  });

  orderPhotoFiles = [];
  orderForm.hidden = true;
  orderConfirmation.hidden = false;
  document.querySelector("#order-confirmation-title").textContent = `Pedido ${currentOrder.number} preparado`;
  shareMessage.textContent = "Pedido salvo como pendente. Preparando as fotos para compartilhamento.";
  shareOrderButton.disabled = true;
  cart.splice(0, cart.length);
  renderCart({ preservePreparedOrder: true });

  let preparedPhotoFiles = [];
  try {
    preparedPhotoFiles = await Promise.all(orderItems.map(async (item) => {
      if (!item.imageUrl || !await validateProductImage(item.imageUrl)) throw new Error("Imagem indisponível.");
      const response = await fetch(item.imageUrl);
      if (!response.ok) throw new Error("Não foi possível carregar uma foto.");
      const imageBlob = await response.blob();
      const extension = item.imagePath.split(".").pop() || "jpg";
      const fileName = `${item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${extension}`;
      return new File([imageBlob], fileName, { type: imageBlob.type || "image/jpeg" });
    }));
  } catch (error) {
    preparedPhotoFiles = [];
  }
  if (preparationGeneration !== orderPreparationGeneration) return;
  orderPhotoFiles = preparedPhotoFiles;

  orderMessage.textContent = "";
  const filesReady = orderPhotoFiles.length === orderItems.length;
  const supportsFileShare = filesReady && supportsNativeFileShare(orderPhotoFiles);
  const imageLinkCount = orderItems.filter((item) => getProductImageShareUrl(item.imagePath)).length;
  const localLinkNote = isLocalNetworkOrigin() ? " Em teste local, os links usam o endereco desta rede e nao sao URLs publicas." : "";
  const manualPhotoInstructions = document.querySelector("#manual-photo-instructions");
  shareOrderButton.disabled = !supportsFileShare;
  if (supportsFileShare) {
    shareMessage.textContent = "Pedido salvo como pendente neste navegador. A venda e a baixa do estoque só acontecem quando o lojista confirmar no painel. Compartilhe o pedido e as fotos pelo WhatsApp.";
    manualPhotoInstructions.textContent = imageLinkCount
      ? "Os links das fotos tamb\u00e9m est\u00e3o no texto do pedido. Se preferir enviar arquivos, baixe as fotos abaixo e anexe-as na conversa."
      : "Se preferir enviar arquivos manualmente, baixe as fotos abaixo e anexe-as na conversa do WhatsApp.";
  } else if (!filesReady && imageLinkCount) {
    shareMessage.textContent = "O compartilhamento automatico nao ficou pronto neste acesso. O pedido continua pronto e inclui links para abrir cada imagem; voce tambem pode baixar os arquivos abaixo.";
    manualPhotoInstructions.textContent = "Use os links das fotos no texto ou baixe cada imagem. Depois abra o WhatsApp com o pedido e, se quiser anexar os arquivos, use o botao de anexo.";
  } else if (!filesReady) {
    shareMessage.textContent = "O compartilhamento automatico nao ficou pronto neste acesso. O pedido continua pronto; baixe as imagens abaixo e abra o WhatsApp com o pedido.";
    manualPhotoInstructions.textContent = "Este acesso local nao fornece links publicos. Baixe cada foto, abra o WhatsApp com o pedido e use o botao de anexo.";
  } else if (imageLinkCount) {
    shareMessage.textContent = `Este navegador n\u00e3o oferece o envio autom\u00e1tico de fotos. O pedido continua pronto e inclui links para abrir cada imagem. Voc\u00ea tamb\u00e9m pode baixar os arquivos abaixo.${localLinkNote}`;
    manualPhotoInstructions.textContent = "Para anexar arquivos, baixe cada foto, abra o WhatsApp com o pedido e use o bot\u00e3o de anexo. Os links das imagens tamb\u00e9m seguem no texto.";
  } else {
    shareMessage.textContent = "Este navegador n\u00e3o oferece o envio autom\u00e1tico de fotos. O pedido continua pronto. Baixe as imagens abaixo e anexe-as na conversa do WhatsApp.";
    manualPhotoInstructions.textContent = "Este acesso local n\u00e3o fornece links p\u00fablicos. Baixe cada foto, abra o WhatsApp com o pedido e use o bot\u00e3o de anexo.";
  }
  document.querySelector("#order-confirmation-title").focus();
});

shareOrderButton.addEventListener("click", () => {
  if (!supportsNativeFileShare(orderPhotoFiles)) return;
  try {
    navigator.share({
      files: orderPhotoFiles,
      title: `Pedido ${storeConfig.name}`,
      text: currentOrderMessage
    }).then(() => {
      shareMessage.textContent = "Compartilhamento concluído. Confira no WhatsApp se as fotos e o pedido foram enviados ao destinatário correto.";
    }).catch((error) => {
      if (error.name !== "AbortError") {
        shareMessage.textContent = "N\u00e3o foi poss\u00edvel abrir o menu de compartilhamento. Seu pedido continua pronto; use os links ou baixe as fotos e abra o WhatsApp.";
      }
    });
  } catch (error) {
    shareMessage.textContent = "N\u00e3o foi poss\u00edvel abrir o menu de compartilhamento. Seu pedido continua pronto; use os links ou baixe as fotos e abra o WhatsApp.";
  }
});

openWhatsappButton.addEventListener("click", () => {
  const whatsappPhone = String(storeConfig.contact?.whatsapp || "").replace(/\D/g, "");
  if (!whatsappPhone) {
    shareMessage.textContent = "O WhatsApp da loja ainda não foi configurado.";
    return;
  }
  const whatsappUrl = `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(currentOrderMessage)}`;
  const whatsappWindow = window.open("about:blank", "_blank");
  if (whatsappWindow) {
    whatsappWindow.opener = null;
    whatsappWindow.location.href = whatsappUrl;
  } else {
    window.location.href = whatsappUrl;
  }
});

editOrderButton.addEventListener("click", () => {
  if (!currentOrder || currentOrder.status !== "pending") {
    shareMessage.textContent = "Somente um pedido pendente pode ser editado.";
    return;
  }
  orderPreparationGeneration += 1;
  cart.splice(0, cart.length, ...currentOrderItems.map((item) => ({
    ...item,
    variation: item.variation && typeof item.variation === "object" ? { ...item.variation } : item.variation
  })));
  orderName.value = currentOrder.customer.name;
  orderPhone.value = currentOrder.customer.phone;
  orderAddress.value = currentOrder.customer.address;
  editingCurrentOrder = true;
  renderCart();
  orderConfirmation.hidden = true;
  orderForm.hidden = false;
  orderName.focus();
});

renderCart();
applyStoreConfiguration();
renderClothingCatalog();
renderFootwearCatalog();
renderSupplementCatalog();
renderAccessoryCatalog();
prepareClothingCards();
