// Contract for a future server-side payment integration.
// This browser demo has no backend port and therefore cannot approve payments.
// The backend implementation must verify webhook signatures and payment state
// before it calls the order service with confirmationSource: "payment-provider".
(() => {
  function createBackendPort(backendPort = null) {
    return Object.freeze({
      async confirmVerifiedPayment(providerEvent) {
        if (!backendPort || typeof backendPort.confirmVerifiedPayment !== "function") {
          return { ok: false, code: "BACKEND_REQUIRED", error: "A confirmação de pagamento exige um backend com validação de webhook." };
        }
        if (providerEvent == null) return { ok: false, code: "INVALID_EVENT", error: "Evento de pagamento ausente." };
        return backendPort.confirmVerifiedPayment(providerEvent);
      }
    });
  }

  window.PaymentConfirmationAdapter = { createBackendPort };
  window.paymentConfirmationAdapter = createBackendPort();
})();
