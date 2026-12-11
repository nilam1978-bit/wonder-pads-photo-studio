(() => {
  const edge = 1600;
  const maxPixels = 12000000;
  const canvas = (width, height) => {
    const element = document.createElement('canvas');
    element.width = width;
    element.height = height;
    return element;
  };

  async function loadImage(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function asPng(element) {
    return new Promise((resolve, reject) => {
      element.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not make the PNG.')), 'image/png');
    });
  }

  function outlinePath(outline) {
    if (!outline || typeof outline.path !== 'string' ||
        !/^[\s0-9EeMmLlHhVvCcSsQqTtAaZz+.,-]+$/.test(outline.path) ||
        !Array.isArray(outline.bounds) || outline.bounds.length !== 4 ||
        !outline.bounds.every(Number.isFinite) || outline.bounds[2] <= 0 || outline.bounds[3] <= 0) {
      throw new Error('This outline needs a closed SVG path and a valid viewBox.');
    }
    return new Path2D(outline.path);
  }

  function readSVG(source) {
    const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
    const shape = root.children[0];
    if (root.localName !== 'svg' || root.children.length !== 1 ||
        shape?.localName !== 'path' || shape.hasAttribute('transform') || root.hasAttribute('transform')) {
      throw new Error('Choose a silhouette SVG with a single path, such as a Silhouette Studio export.');
    }
    const bounds = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const outline = { path: shape.getAttribute('d'), bounds };
    outlinePath(outline);
    return outline;
  }

  function makeOpening(outline) {
    const shape = outlinePath(outline);
    const [x, y, width, height] = outline.bounds;
    const padding = Math.max(width, height) * 0.07;
    const scale = edge / (Math.max(width, height) + 2 * padding);
    const opening = canvas(Math.max(1, Math.round((width + 2 * padding) * scale)),
      Math.max(1, Math.round((height + 2 * padding) * scale)));
    const context = opening.getContext('2d');
    context.setTransform(scale, 0, 0, scale, (padding - x) * scale, (padding - y) * scale);
    context.fill(shape);
    return opening;
  }

  async function readCutout(blob) {
    const image = await loadImage(blob);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width * height > maxPixels) throw new Error('Choose a cutout smaller than 12 megapixels.');
    const opening = canvas(width, height);
    const context = opening.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const pixel = context.getImageData(0, 0, 1, 1).data;
    const outsideColor = '#' + Array.from(pixel.slice(0, 3), n => n.toString(16).padStart(2, '0')).join('');
    context.globalCompositeOperation = 'source-out';
    context.fillRect(0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let open = false;
    let covered = false;
    for (let i = 3; i < pixels.length && !(open && covered); i += 4) {
      open ||= pixels[i] === 255;
      covered ||= pixels[i] === 0;
    }
    if (!open || !covered || pixels[3] !== 0 || pixels[width * 4 - 1] !== 0 ||
        pixels[(height - 1) * width * 4 + 3] !== 0 || pixels[pixels.length - 1] !== 0) {
      throw new Error('Choose a PNG with a transparent opening and solid outer corners.');
    }
    return { mask: opening, outsideColor };
  }

  function draw(element, { opening, color, fabric, placement, limit }) {
    const scale = Math.min(1, (limit || Infinity) / Math.max(opening.width, opening.height));
    const width = Math.max(1, Math.round(opening.width * scale));
    const height = Math.max(1, Math.round(opening.height * scale));
    element.width = width;
    element.height = height;
    const context = element.getContext('2d');
    if (fabric) {
      const angle = placement.angle * Math.PI / 180;
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const cover = Math.max((width * cos + height * sin) / fabric.naturalWidth,
        (width * sin + height * cos) / fabric.naturalHeight);
      const fabricWidth = fabric.naturalWidth * cover * placement.zoom;
      const fabricHeight = fabric.naturalHeight * cover * placement.zoom;
      const offsetX = placement.x * width;
      const offsetY = placement.y * height;
      const localX = Math.cos(angle) * offsetX + Math.sin(angle) * offsetY;
      const localY = -Math.sin(angle) * offsetX + Math.cos(angle) * offsetY;
      const maxX = Math.max(0, (fabricWidth - width * cos - height * sin) / 2);
      const maxY = Math.max(0, (fabricHeight - width * sin - height * cos) / 2);
      const clamp = (value, max) => Math.max(-max, Math.min(max, value));
      context.save();
      context.translate(width / 2, height / 2);
      context.rotate(angle);
      context.translate(clamp(localX, maxX), clamp(localY, maxY));
      context.drawImage(fabric, -fabricWidth / 2, -fabricHeight / 2, fabricWidth, fabricHeight);
      context.restore();

      // Keep the fabric inside the opening before painting the opaque surround.
      context.globalCompositeOperation = 'destination-in';
      context.drawImage(opening, 0, 0, width, height);
    }
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    if (!fabric) {
      context.globalCompositeOperation = 'destination-out';
      context.drawImage(opening, 0, 0, width, height);
    }
    context.globalCompositeOperation = 'source-over';
  }

  window.WPMockup = { canvas, loadImage, asPng, outlinePath, readSVG, makeOpening, readCutout, draw };
})();
