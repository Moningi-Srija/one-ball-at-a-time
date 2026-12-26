# Reward artwork

The `cake`, `clock`, `sports_bra` and `nails` reward IDs use original, generated illustrations inspired by the owner's references. Art selection does not change point targets or allocations. Other presets retain their original SVG art.

Selected assets (generated with the built-in image-generation tool, not the API/CLI fallback):

- `assets/rewards/lava-cake-v1.png` — transparent chocolate lava cake.
- `assets/rewards/digital-clock-v1.png` — transparent mirrored digital alarm clock.
- `assets/rewards/pink-racerback-v1.png` — transparent raspberry-pink racerback sports bra, garment only.
- `assets/rewards/pink-pearl-nails-v1.png` — transparent hand with a glossy pearl-pink almond manicure; the nails preset has a 100-point target.

The original alpha channels are preserved. The clock has a fixed SVG silhouette clip to keep edge artifacts outside the product from appearing in the UI. These figures show a faded grayscale base, with the full-colour layer revealed from bottom to top over the visible object's height. At 0% no colour is revealed; at 100% the entire object is revealed. Reduced-motion preferences disable the reveal animation.

Only these fixed local asset URLs can be used by the renderer. The preview explicitly allows them, production serves them through the existing `/assets` route, and the service worker caches them. No reference photo or watermark is shipped.

## Final generation prompts

### Lava cake

Use case: product-mockup. Asset type: transparent cutout for a personal reward progress card in a website. Input image 1: subject reference only, not an edit target. Create an original realistic, appetizing chocolate lava cake with a small cylindrical sponge, thick glossy melted chocolate on top dripping down the sides and pooling closely around its base. Similar type of dessert to the reference, but a new rendering, not a copy. Slightly elevated three-quarter front view, centered, entire cake and tight chocolate puddle visible, fills about 85% of a square canvas with clean margins. Rich dark chocolate and warm highlights, premium product illustration with believable sponge texture, legible silhouette at 200 pixels. Genuinely transparent background; no checkerboard painted into the image, no surface or plate, no utensils, no text, no watermark, no logo, no floating decorations. One cake only.

### Digital alarm clock

Use case: product-mockup. Create one clean isolated premium 3D product illustration for a website reward card: a wide rectangular digital alarm clock, silver metallic outer body, reflective warm grey mirror front, rounded corners, top with five discreet grey buttons. Bright white seven-segment digits read exactly '7:00'. The rectangular clock is 2.4 times wider than tall, slight three-quarter perspective, mainly front-facing, centered and fully visible with padding. Genuine transparent alpha background. Sharp clean simple silhouette with no shadows outside the object, no haze, no flecks or speckles. Metallic surfaces are softly lit and smooth. No floor, no backdrop, no checkerboard, no scene, no room reflections, no props, no brands, no labels, no extra text. A single unified object with polished edges, elegant rather than cartoonish.

### Pink racerback sports bra

Use case: product-mockup. Asset type: transparent product illustration for a personal reward progress card. Input image 1 is a garment colour and style reference only, not an edit target. Create an original photorealistic raspberry-pink racerback sports bra, shown as an isolated garment with no person or mannequin. Rounded scoop neckline, wide supportive shoulder straps, smooth matte stretch fabric, neat curved seams, broad underband, racerback straps visible behind the neckline. Straight-on front product view, centered on a square canvas, entire garment visible with about 10% transparent margin. Soft studio light, tactile fabric detail, elegant realistic catalogue styling. Genuine transparent background; no painted checkerboard, no props, no floor, no text, no watermark, no logo. One garment only, no human body or skin.

### Pink pearl nails — hand version

Use case: product-mockup. Asset type: transparent illustration for a personal reward progress card on a website. Input image 1 is a manicure style, nail shape, colour and skin-tone reference only, not an edit target. Create an original photorealistic beauty illustration of one elegant adult hand showing a fresh manicure. Warm medium-brown skin, natural skin texture, anatomically correct exactly five digits. Back of the hand facing the viewer in a relaxed softly curled manicure-display pose, all five fingernails visible and easy to read. A short wrist section ends neatly at the bottom; no arm, torso or face. Medium-length rounded almond nails matching the reference: milky blush pink with glossy pearlescent cat-eye shimmer and soft diagonal white highlights. No nail art or patterns. Entire hand and fingertips visible, centered on a square canvas, balanced upright composition, around 10 percent transparent padding. Soft studio light, graceful sophisticated beauty editorial look, believable fingers and joints, clean silhouette legible at 200 pixels. Genuinely transparent alpha background. No rings, no jewellery, no sleeves, no props, no text, no logo, no watermark, no nail polish bottle, no floating sparkle decorations, no painted checkerboard, no drop shadow outside the hand. This is a new illustration, not a copy of the reference person or background.
