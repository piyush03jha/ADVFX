import type { ShopCategory } from "@/lib/category-api";

const topics = [
  { match: /anime|manga/i, copy: "Buying anime figures online in India? Compare anime statues and character figurines by size, design, price and display details. Check product photographs and available 3D previews before choosing an option within your budget." },
  { match: /cosplay|helmet|mask|prop/i, copy: "Explore 3D printed cosplay props and display models. Check dimensions and intended use; for custom cosplay helmets or masks, send measurements and references through our custom studio." },
  { match: /gaming|video.game|gamer/i, copy: "Find gaming collectibles and character models for a desk, shelf or display setup. Compare available sizes and product details before ordering." },
  { match: /superhero|marvel|dc.comic/i, copy: "Explore superhero figurines and display models. Compare available sizes and check photos and previews to choose a piece for your collection." },
  { match: /miniature/i, copy: "Compare 3D printed miniatures by dimensions, detail and material where specified. Check available options or request a particular design in the custom studio." },
  { match: /gift|personaliz/i, copy: "Choose a physical 3D printed gift for a collector or a personalized occasion. Check delivery information or request a custom piece using reference photos." },
  { match: /toy/i, copy: "Explore 3D printed toys and collectible display models in India. Check the intended age and use of each product; decorative models are not necessarily suitable as children’s toys." },
  { match: /decor/i, copy: "Compare decorative 3D printed models by dimensions, style and available finish. Find a physical piece that suits your shelf or desk." },
];

export function categorySeo(category: ShopCategory) {
  const label = category.name.trim();
  const topic = topics.find((entry) => entry.match.test(label + " " + category.slug));
  const provided = category.description?.trim().replace(/\s+/g, " ");
  const fallback = topic?.copy ?? `Explore ${label.toLowerCase()} at Voxel3D. Compare physical 3D printed models, sizes and product details before ordering online in India.`;
  return { title: `${label} | 3D Printed Models in India`, heading: label, description: provided || fallback, copy: provided || fallback };
}
