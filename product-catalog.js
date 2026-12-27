// Catálogo central e configuração do segmento ativo.
// Produto: id, sku, name, description, category, subcategory, price { regular,
// promotional }, image { src, alt }, stock (number ou null), saleUnit,
// variations e attributes. Variações com saldo próprio usam id, sku e stock.
window.PRODUCT_CATALOG = {
  segment: {
    id: "fitness",
    name: "Fitness",
    mainCategories: ["leggings", "tops", "camisetas"],
    cardAttributes: ["audience", "color"],
    attributeLabels: {
      audience: "Público",
      size: "Tamanho",
      color: "Cor",
      fabric: "Tecido",
      brand: "Marca",
      type: "Tipo",
      weight: "Peso",
      flavor: "Sabor",
      material: "Material"
    }
  },
  products: [
    {
      id: "def-0001",
      sku: "SKU-DEF-0001",
      name: "Legging Move",
      description: "",
      category: "leggings",
      subcategory: "",
      price: { regular: 159.90, promotional: null },
      image: {
        src: "images/products/legging-move.jpg",
        alt: "Legging fitness preta em fotografia de estúdio"
      },
      stock: null,
      saleUnit: "unidade",
      variations: [],
      attributes: { audience: "feminino", color: "preto" },
      status: "active"
    },
    {
      id: "def-0002",
      sku: "SKU-DEF-0002",
      name: "Top Ritmo",
      description: "",
      category: "tops",
      subcategory: "",
      price: { regular: 99.90, promotional: null },
      image: {
        src: "images/products/top-ritmo.jpg",
        alt: "Top fitness vermelho em fotografia de estúdio"
      },
      stock: null,
      saleUnit: "unidade",
      variations: [],
      attributes: { audience: "feminino", color: "terracota" },
      status: "active"
    },
    {
      id: "def-0003",
      sku: "SKU-DEF-0003",
      name: "Camiseta Fluxo",
      description: "",
      category: "camisetas",
      subcategory: "",
      price: { regular: 119.90, promotional: null },
      image: {
        src: "images/products/camiseta-fluxo.jpg",
        alt: "Camiseta masculina areia em manequim"
      },
      stock: null,
      saleUnit: "unidade",
      variations: [],
      attributes: { audience: "masculino", color: "areia" },
      status: "active"
    }
  ]
};
