const cart = [];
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
let orderPhotoFiles = [];

function formatPrice(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(value);
}

function renderCart() {
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  cartCount.textContent = itemCount;
  cartTotal.textContent = formatPrice(total);
  checkoutButton.disabled = itemCount === 0;

  if (cart.length === 0) {
    orderForm.hidden = true;
    orderConfirmation.hidden = true;
    orderForm.reset();
    orderMessage.textContent = "";
    shareMessage.textContent = "";
    currentOrderMessage = "";
    orderPhotoFiles = [];
    cartItems.innerHTML = '<p class="empty-cart">Seu carrinho ainda está vazio.</p>';
    return;
  }

  cartItems.innerHTML = cart.map((item, index) => `
    <div class="cart-item">
      <div>
        <strong>${item.name} × ${item.quantity}</strong>
        <p>${formatPrice(item.price * item.quantity)}</p>
      </div>
      <button class="remove-item" type="button" data-remove="${index}">Remover</button>
    </div>
  `).join("");
}

function openDialog(id) {
  const dialog = document.getElementById(id);
  dialog.hidden = false;
  const firstInput = dialog.querySelector("input");
  if (firstInput) firstInput.focus();
}

function closeDialog(id) {
  document.getElementById(id).hidden = true;
}

document.querySelector("#login-open").addEventListener("click", () => openDialog("login-modal"));
document.querySelector("#cart-open").addEventListener("click", () => openDialog("cart-panel"));

document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => closeDialog(button.dataset.close));
});

document.querySelectorAll(".overlay").forEach((overlay) => {
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeDialog(overlay.id);
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    document.querySelectorAll(".overlay:not([hidden])").forEach((overlay) => closeDialog(overlay.id));
  }
});

document.querySelectorAll(".add-button").forEach((button) => {
  button.addEventListener("click", () => {
    const product = cart.find((item) => item.name === button.dataset.product);
    if (product) {
      product.quantity += 1;
    } else {
      cart.push({
        name: button.dataset.product,
        price: Number(button.dataset.price),
        quantity: 1,
        imageUrl: button.closest(".product-card").querySelector(".product-image img").src,
        imagePath: button.closest(".product-card").querySelector(".product-image img").getAttribute("src")
      });
    }
    renderCart();
  });
});

cartItems.addEventListener("click", (event) => {
  const removeButton = event.target.closest("[data-remove]");
  if (!removeButton) return;
  cart.splice(Number(removeButton.dataset.remove), 1);
  renderCart();
});

document.querySelector("#login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  document.querySelector("#login-message").textContent =
    "Formulário validado. Para entrar de verdade, é necessário conectar um sistema de autenticação.";
});

checkoutButton.addEventListener("click", () => {
  if (cart.length === 0) return;
  document.querySelector("#cart-message").textContent = "";
  orderMessage.textContent = "";
  orderConfirmation.hidden = true;
  orderForm.hidden = false;
  orderName.focus();
});

[orderName, orderPhone, orderAddress].forEach((field) => {
  field.addEventListener("input", () => field.setCustomValidity(""));
});

orderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (cart.length === 0 || !orderForm.reportValidity()) return;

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
  const products = orderItems.map((item) => [
    `• ${item.name}`,
    `  Quantidade: ${item.quantity}`,
    `  Preço unitário: ${formatPrice(item.price)}`,
    `  Subtotal: ${formatPrice(item.price * item.quantity)}`
  ].join("\n")).join("\n\n");
  currentOrderMessage = [
    "Olá! Gostaria de fazer um pedido na Daniele Estilo Fitness.",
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

  orderPhotoFiles = [];
  try {
    orderPhotoFiles = await Promise.all(orderItems.map(async (item) => {
      const response = await fetch(item.imageUrl);
      if (!response.ok) throw new Error("Não foi possível carregar uma foto.");
      const imageBlob = await response.blob();
      const extension = item.imagePath.split(".").pop() || "jpg";
      const fileName = `${item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${extension}`;
      return new File([imageBlob], fileName, { type: imageBlob.type || "image/jpeg" });
    }));
  } catch (error) {
    orderPhotoFiles = [];
  }

  orderMessage.textContent = "";
  orderForm.hidden = true;
  orderConfirmation.hidden = false;
  let supportsFileShare = false;
  try {
    supportsFileShare = Boolean(orderPhotoFiles.length && navigator.canShare?.({ files: orderPhotoFiles }) && navigator.share);
  } catch (error) {
    supportsFileShare = false;
  }
  if (supportsFileShare) {
    shareOrderButton.disabled = false;
    shareMessage.textContent = "Compartilhe pedido e fotos pelo menu do aparelho; escolha o WhatsApp e confirme o destinatário.";
  } else {
    shareOrderButton.disabled = true;
    shareMessage.textContent = "O compartilhamento de fotos não está disponível neste navegador. Baixe cada foto acima e abra o WhatsApp para anexá-las ao pedido.";
  }
});

shareOrderButton.addEventListener("click", () => {
  if (!orderPhotoFiles.length || !navigator.share) return;
  try {
    navigator.share({
      files: orderPhotoFiles,
      title: "Pedido Daniele Estilo Fitness",
      text: currentOrderMessage
    }).then(() => {
      shareMessage.textContent = "Compartilhamento concluído. Confira no WhatsApp se as fotos e o pedido foram enviados ao destinatário correto.";
    }).catch((error) => {
      if (error.name !== "AbortError") {
        shareMessage.textContent = "Não foi possível compartilhar agora. Baixe cada foto acima e abra o WhatsApp para anexá-las ao pedido.";
      }
    });
  } catch (error) {
    shareMessage.textContent = "Não foi possível compartilhar agora. Baixe cada foto acima e abra o WhatsApp para anexá-las ao pedido.";
  }
});

openWhatsappButton.addEventListener("click", () => {
  const whatsappUrl = `https://wa.me/5561998480270?text=${encodeURIComponent(currentOrderMessage)}`;
  const whatsappWindow = window.open("about:blank", "_blank");
  if (whatsappWindow) {
    whatsappWindow.opener = null;
    whatsappWindow.location.href = whatsappUrl;
  } else {
    window.location.href = whatsappUrl;
  }
});

editOrderButton.addEventListener("click", () => {
  orderConfirmation.hidden = true;
  orderForm.hidden = false;
  orderName.focus();
});

renderCart();
