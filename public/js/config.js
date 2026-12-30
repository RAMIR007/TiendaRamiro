// js/config.js — Configuración base de la tienda.
// Las categorías de esta lista son respaldo inicial; las categorías activas
// se sincronizan desde Supabase y se administran desde el panel.

const STORE_CONFIG = {
  brand: {
    name: 'RamiroX Market',
    tagline: 'Moda · Calzado · Accesorios — Pedidos por WhatsApp',
    studio: 'RX Web Studio',
    studioWhatsApp: '5358382989'
  },

  // Número que recibe los pedidos. Formato internacional, sin "+" ni espacios.
  // Cuba: 53 + número (ej. 5358382989).
  whatsappPhone: '5358382989',

  // Gestor que firma los vales (válido para las dinámicas de recolección/venta
  // cuyas comisiones van a la cuenta del vendedor asociado). Sale impreso en el vale.
  gestor: {
    name: 'Ramiro',
    phone: '5358382989'
  },


  currency: 'USD',
  locale: 'es-ES',

  // Categorías predeterminadas usadas como respaldo antes de conectar Supabase.
  categories: [
    { key: 'moda', label: 'Moda', emoji: '👟' },
    { key: 'tecnologia', label: 'Tecnología', emoji: '⚡' },
    { key: 'hogar', label: 'Hogar', emoji: '🏠' }
  ],

  checkout: {
    // Fallback seguro. El valor efectivo se carga desde public.store_settings.
    // Si no se puede verificar el ajuste remoto, la recogida permanece desactivada.
    allowPickup: false,
    minNameLength: 3,
    minAddressLength: 5,
    minPhoneDigits: 8,
    maxPhoneDigits: 15
  }
};

// Claves de caché local. Los datos reales viven en Supabase; localStorage
// solo guarda el catálogo para que la primera pintura sea instantánea.
const STORAGE_KEYS = {
  products: 'rx_store_products',
  cart: 'rx_store_cart',
  sellerCode: 'rx_seller_code',
  referral: 'rx_referral_attribution'
};

// Imagen de respaldo cuando un producto no tiene ninguna válida.
const PRODUCT_PLACEHOLDER_IMAGE = '/img/placeholder-800.webp';

// Etiqueta legible de una categoría a partir de su clave.
function getCategoryLabel(categoryKey) {
  const found = STORE_CONFIG.categories.find((category) => category.key === categoryKey);
  return found ? found.label : 'General';
}
