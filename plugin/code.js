// Executa no Figma os comandos recebidos do servidor MCP local.
// JavaScript puro, sem build. Evita "?.", "??" e spread de objeto por compatibilidade com o sandbox.

figma.showUI(__html__, { width: 340, height: 170, themeColors: true });

var MAX_NODES = 500;
var DEFAULT_FONT = { family: 'Inter', style: 'Regular' };

function info() {
  return { file: figma.root.name, page: figma.currentPage.name, editor: figma.editorType };
}

figma.on('currentpagechange', function () { figma.ui.postMessage({ type: 'info', info: info() }); });

figma.ui.onmessage = async function (msg) {
  if (msg.type === 'ready') {
    figma.ui.postMessage({ type: 'init', info: info(), token: await figma.clientStorage.getAsync('token') });
  } else if (msg.type === 'token') {
    await figma.clientStorage.setAsync('token', msg.token);
  } else if (msg.type === 'command') {
    var c = msg.command;
    try {
      var h = Object.prototype.hasOwnProperty.call(handlers, c.method) ? handlers[c.method] : null;
      if (!h) throw new Error('Comando desconhecido no plugin: ' + c.method);
      if (WRITES.indexOf(c.method) >= 0 && figma.editorType !== 'figma') {
        throw new Error('O Dev Mode é somente leitura. Mude para o modo Design para editar.');
      }
      var result = await h(c.params);
      if (WRITES.indexOf(c.method) >= 0) figma.commitUndo(); // cada chamada vira um Ctrl+Z
      figma.ui.postMessage({ type: 'result', id: c.id, result: result });
    } catch (e) {
      figma.ui.postMessage({ type: 'result', id: c.id, error: String((e && e.message) || e) });
    }
  }
};

// ---------- utilidades ----------

function round(n) { return Math.round(n * 100) / 100; }
function isMixed(v) { return v === figma.mixed; }

function toHex(c, opacity) {
  function h(v) { return Math.round(v * 255).toString(16).padStart(2, '0').toUpperCase(); }
  var a = (c.a === undefined ? 1 : c.a) * (opacity === undefined ? 1 : opacity);
  return '#' + h(c.r) + h(c.g) + h(c.b) + (a < 1 ? h(a) : '');
}

function parseHex(s) {
  var m = /^#?([0-9a-f]{3,8})$/i.exec(String(s).trim());
  var h = m && m[1];
  if (h && (h.length === 3 || h.length === 4)) h = h.split('').map(function (x) { return x + x; }).join('');
  if (!h || (h.length !== 6 && h.length !== 8)) throw new Error('Cor inválida: "' + s + '". Use #RRGGBB ou #RRGGBBAA.');
  function p(i) { return parseInt(h.substr(i, 2), 16) / 255; }
  return { r: p(0), g: p(2), b: p(4), a: h.length === 8 ? p(6) : 1 };
}

function solid(hex) {
  if (hex === 'none') return [];
  var c = parseHex(hex);
  return [{ type: 'SOLID', color: { r: c.r, g: c.g, b: c.b }, opacity: c.a }];
}

async function getNode(id) {
  var s = String(id || '');
  var m = /[?&]node-id=([^&]+)/.exec(s);
  if (m) s = decodeURIComponent(m[1]).replace(/-/g, ':');
  else if (/^\d+-\d+$/.test(s)) s = s.replace('-', ':');
  var node = await figma.getNodeByIdAsync(s);
  if (!node) throw new Error('Nó não encontrado: ' + id);
  if (node.type === 'PAGE') await node.loadAsync();
  return node;
}

async function getSceneNode(id) {
  var node = await getNode(id);
  if (node.type === 'PAGE' || node.type === 'DOCUMENT') throw new Error('Esta operação não se aplica a páginas ou ao documento.');
  return node;
}

async function getParent(id) {
  var p = id ? await getNode(id) : figma.currentPage;
  if (!('appendChild' in p) || p.type === 'DOCUMENT') throw new Error('O nó ' + id + ' não aceita filhos.');
  return p;
}

function brief(n) {
  var o = { id: n.id, name: n.name, type: n.type };
  if ('width' in n) { o.x = round(n.x); o.y = round(n.y); o.width = round(n.width); o.height = round(n.height); }
  return o;
}

// ---------- leitura ----------

async function variableName(alias, ctx) {
  if (!(alias.id in ctx.vars)) {
    var v = await figma.variables.getVariableByIdAsync(alias.id);
    ctx.vars[alias.id] = v ? v.name : alias.id;
  }
  return ctx.vars[alias.id];
}

async function paints(list, ctx) {
  if (isMixed(list)) return 'mixed';
  var out = [];
  for (var p of list) {
    if (p.visible === false) continue;
    if (p.type === 'SOLID') {
      var hex = toHex(p.color, p.opacity);
      var bound = p.boundVariables && p.boundVariables.color;
      out.push(bound ? { color: hex, variable: await variableName(bound, ctx) } : hex);
    } else if (p.gradientStops) {
      out.push({ type: p.type, opacity: p.opacity, transform: p.gradientTransform, stops: p.gradientStops.map(function (s) { return { position: round(s.position), color: toHex(s.color) }; }) });
    } else {
      out.push({ type: p.type, scaleMode: p.scaleMode, imageHash: p.imageHash });
    }
  }
  return out;
}

async function styleName(id, ctx) {
  if (!(id in ctx.styles)) {
    var s = await figma.getStyleByIdAsync(id);
    ctx.styles[id] = s ? s.name : id;
  }
  return ctx.styles[id];
}

function unit(v) {
  if (isMixed(v)) return 'mixed';
  if (v.unit === 'AUTO') return 'auto';
  return round(v.value) + (v.unit === 'PERCENT' ? '%' : 'px');
}

function mixedOr(v) { return isMixed(v) ? 'mixed' : v; }

async function serialize(n, depth, ctx) {
  ctx.count++;
  var o = brief(n);
  if (n.type === 'PAGE') {
    o.children = [];
    for (var c of n.children) o.children.push(brief(c));
    return o;
  }
  if (n.visible === false) o.visible = false;
  if (n.rotation) o.rotation = round(n.rotation);
  if ('opacity' in n && n.opacity < 1) o.opacity = round(n.opacity);

  if ('layoutMode' in n && n.layoutMode !== 'NONE') {
    o.layout = {
      mode: n.layoutMode, gap: n.itemSpacing,
      padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft],
      primaryAlign: n.primaryAxisAlignItems, counterAlign: n.counterAxisAlignItems
    };
    if (n.layoutWrap === 'WRAP') { o.layout.wrap = true; o.layout.rowGap = n.counterAxisSpacing; }
  }
  if (n.layoutSizingHorizontal) o.sizing = [n.layoutSizingHorizontal, n.layoutSizingVertical];
  if (n.layoutPositioning === 'ABSOLUTE') o.positioning = 'ABSOLUTE';
  if (n.clipsContent) o.clipsContent = true;

  if ('fills' in n && (isMixed(n.fills) || n.fills.length)) {
    var f = await paints(n.fills, ctx);
    if (f.length) o.fills = f;
  }
  if ('strokes' in n && n.strokes.length) {
    var s = await paints(n.strokes, ctx);
    if (s.length) { o.strokes = s; o.strokeWeight = mixedOr(n.strokeWeight); o.strokeAlign = n.strokeAlign; }
  }
  if ('cornerRadius' in n && n.cornerRadius) {
    o.cornerRadius = isMixed(n.cornerRadius) ? [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] : n.cornerRadius;
  }
  if ('effects' in n && n.effects.length) {
    o.effects = n.effects.filter(function (e) { return e.visible !== false; }).map(function (e) {
      var x = { type: e.type, radius: e.radius };
      if (e.color) x.color = toHex(e.color);
      if (e.offset) x.offset = [e.offset.x, e.offset.y];
      if (e.spread) x.spread = e.spread;
      return x;
    });
  }
  if (n.type === 'TEXT') {
    o.characters = n.characters;
    o.text = {
      font: isMixed(n.fontName) ? 'mixed' : n.fontName.family + ' ' + n.fontName.style,
      size: mixedOr(n.fontSize), lineHeight: unit(n.lineHeight), letterSpacing: unit(n.letterSpacing), align: n.textAlignHorizontal
    };
  }

  var styles = {};
  for (var k of ['fillStyleId', 'strokeStyleId', 'textStyleId', 'effectStyleId']) {
    if (k in n && n[k] && !isMixed(n[k])) styles[k.replace('StyleId', '')] = await styleName(n[k], ctx);
  }
  if (Object.keys(styles).length) o.styles = styles;

  var bound = {};
  for (var b in (n.boundVariables || {})) {
    var alias = n.boundVariables[b];
    if (b !== 'fills' && b !== 'strokes' && alias && alias.id) bound[b] = await variableName(alias, ctx);
  }
  if (Object.keys(bound).length) o.variables = bound;

  if (n.type === 'INSTANCE') {
    var main = await n.getMainComponentAsync();
    if (main) {
      var set = main.parent && main.parent.type === 'COMPONENT_SET' ? main.parent.name : null;
      o.component = { id: main.id, name: set ? set + ' / ' + main.name : main.name };
    }
    var props = {};
    for (var pk in n.componentProperties) props[pk] = n.componentProperties[pk].value;
    if (Object.keys(props).length) o.properties = props;
  }

  if ('children' in n && n.children.length) {
    if (depth <= 0) o.childCount = n.children.length;
    else {
      o.children = [];
      for (var ch of n.children) {
        if (ctx.count >= MAX_NODES) {
          o.omittedChildren = n.children.length - o.children.length;
          ctx.truncated = true;
          break;
        }
        o.children.push(await serialize(ch, depth - 1, ctx));
      }
    }
  }
  return o;
}

async function describeNodes(nodes, depth) {
  var ctx = { count: 0, vars: {}, styles: {} };
  var out = { nodes: [] };
  for (var n of nodes) out.nodes.push(await serialize(n, depth === undefined ? 4 : depth, ctx));
  if (ctx.truncated) out.note = 'Resultado cortado em ' + MAX_NODES + ' nós. Consulte os filhos com get_node.';
  return out;
}

async function css(n, depth) {
  var o = { id: n.id, name: n.name, css: await n.getCSSAsync() };
  if (depth > 0 && 'children' in n) {
    o.children = [];
    for (var c of n.children) o.children.push(await css(c, depth - 1));
  }
  return o;
}

// ---------- escrita ----------

var STYLE_KEYS = ['name', 'x', 'y', 'width', 'height', 'rotation', 'opacity', 'visible', 'fill', 'stroke', 'strokeWeight',
  'strokeAlign', 'cornerRadius', 'cornerRadii', 'shadow', 'clipsContent', 'layoutMode', 'layoutWrap', 'gap', 'padding',
  'primaryAlign', 'counterAlign', 'sizingHorizontal', 'sizingVertical', 'layoutPositioning', 'characters', 'fontFamily',
  'fontStyle', 'fontSize', 'lineHeight', 'letterSpacing', 'textAlign', 'fillStyleId', 'textStyleId', 'variables', 'properties'];
var CREATE_KEYS = STYLE_KEYS.concat(['type', 'svg', 'componentId', 'componentKey', 'children']);

function checkKeys(o, allowed) {
  for (var k in o) if (allowed.indexOf(k) < 0) throw new Error('Propriedade desconhecida "' + k + '". Aceitas: ' + allowed.join(', '));
}

function four(v, name) {
  if (!Array.isArray(v) || v.length !== 4) throw new Error('"' + name + '" precisa ter quatro números.');
  return v;
}

async function applyText(n, p) {
  var fonts = n.characters.length ? n.getRangeAllFontNames(0, n.characters.length) : [isMixed(n.fontName) ? DEFAULT_FONT : n.fontName];
  for (var f of fonts) await figma.loadFontAsync(f);
  if (p.fontFamily || p.fontStyle) {
    var base = fonts[0];
    var font = { family: p.fontFamily || base.family, style: p.fontStyle || (p.fontFamily ? 'Regular' : base.style) };
    try { await figma.loadFontAsync(font); }
    catch (e) { throw new Error('Fonte indisponível: ' + font.family + ' ' + font.style); }
    n.fontName = font;
  }
  if (p.textStyleId) {
    var st = await figma.getStyleByIdAsync(p.textStyleId);
    if (!st || st.type !== 'TEXT') throw new Error('Estilo de texto não encontrado: ' + p.textStyleId);
    await figma.loadFontAsync(st.fontName);
    await n.setTextStyleIdAsync(p.textStyleId);
  }
  if (p.characters !== undefined) n.characters = p.characters;
  if (p.fontSize !== undefined) n.fontSize = p.fontSize;
  if (p.lineHeight !== undefined) n.lineHeight = { value: p.lineHeight, unit: 'PIXELS' };
  if (p.letterSpacing !== undefined) n.letterSpacing = { value: p.letterSpacing, unit: 'PIXELS' };
  if (p.textAlign) n.textAlignHorizontal = p.textAlign;
}

var TEXT_KEYS = ['characters', 'fontFamily', 'fontStyle', 'fontSize', 'lineHeight', 'letterSpacing', 'textAlign', 'textStyleId'];

// O nó já precisa estar dentro do pai: FILL e ABSOLUTE dependem dele.
async function applyProps(n, p) {
  if (p.name !== undefined) n.name = p.name;
  if (p.properties) {
    if (n.type !== 'INSTANCE') throw new Error('"properties" só vale para INSTANCE.');
    n.setProperties(p.properties);
  }
  var textKeys = TEXT_KEYS.filter(function (k) { return p[k] !== undefined; });
  if (textKeys.length) {
    if (n.type !== 'TEXT') throw new Error('"' + textKeys[0] + '" só vale para TEXT, e ' + n.id + ' é ' + n.type + '.');
    await applyText(n, p);
  } else if (n.type === 'TEXT') {
    await applyText(n, {}); // redimensionar ou vincular variáveis também exige as fontes carregadas
  }
  if (p.fill !== undefined) n.fills = solid(p.fill);
  if (p.fillStyleId) await n.setFillStyleIdAsync(p.fillStyleId);
  if (p.stroke !== undefined) n.strokes = solid(p.stroke);
  if (p.strokeWeight !== undefined) n.strokeWeight = p.strokeWeight;
  if (p.strokeAlign) n.strokeAlign = p.strokeAlign;
  if (p.cornerRadius !== undefined) n.cornerRadius = p.cornerRadius;
  if (p.cornerRadii) {
    var r = four(p.cornerRadii, 'cornerRadii');
    n.topLeftRadius = r[0]; n.topRightRadius = r[1]; n.bottomRightRadius = r[2]; n.bottomLeftRadius = r[3];
  }
  if (p.shadow) {
    n.effects = [{
      type: 'DROP_SHADOW', visible: true, blendMode: 'NORMAL', color: parseHex(p.shadow.color || '#00000040'),
      offset: { x: p.shadow.x || 0, y: p.shadow.y || 0 }, radius: p.shadow.blur || 0, spread: p.shadow.spread || 0
    }];
  }
  if (p.opacity !== undefined) n.opacity = p.opacity;
  if (p.visible !== undefined) n.visible = p.visible;
  if (p.clipsContent !== undefined) n.clipsContent = p.clipsContent;

  if (p.layoutMode) n.layoutMode = p.layoutMode;
  if (p.layoutWrap) n.layoutWrap = p.layoutWrap;
  if (p.gap !== undefined) n.itemSpacing = p.gap;
  if (p.padding) {
    var d = four(p.padding, 'padding');
    n.paddingTop = d[0]; n.paddingRight = d[1]; n.paddingBottom = d[2]; n.paddingLeft = d[3];
  }
  if (p.primaryAlign) n.primaryAxisAlignItems = p.primaryAlign;
  if (p.counterAlign) n.counterAxisAlignItems = p.counterAlign;
  if (p.layoutPositioning) n.layoutPositioning = p.layoutPositioning;

  if (p.width !== undefined || p.height !== undefined) {
    var auto = 'layoutMode' in n && n.layoutMode !== 'NONE';
    if (auto && p.width !== undefined) n.layoutSizingHorizontal = 'FIXED';
    if (auto && p.height !== undefined) n.layoutSizingVertical = 'FIXED';
    // resize() pode fixar os dois eixos; o eixo não informado deve manter HUG/FILL.
    var keepH = p.width === undefined && n.layoutSizingHorizontal, keepV = p.height === undefined && n.layoutSizingVertical;
    n.resize(p.width === undefined ? n.width : p.width, p.height === undefined ? n.height : p.height);
    if (n.type !== 'TEXT') {
      if (keepH === 'HUG' || keepH === 'FILL') n.layoutSizingHorizontal = keepH;
      if (keepV === 'HUG' || keepV === 'FILL') n.layoutSizingVertical = keepV;
    }
    // Largura fixa sem altura: o texto quebra linha e cresce para baixo.
    if (n.type === 'TEXT' && p.height === undefined) n.textAutoResize = 'HEIGHT';
  }
  if (p.sizingHorizontal) n.layoutSizingHorizontal = p.sizingHorizontal;
  if (p.sizingVertical) n.layoutSizingVertical = p.sizingVertical;

  if (p.rotation !== undefined) n.rotation = p.rotation;
  if (p.x !== undefined) n.x = p.x;
  if (p.y !== undefined) n.y = p.y;

  for (var b of (p.variables || [])) {
    var v = await figma.variables.getVariableByIdAsync(b.variableId);
    if (!v) throw new Error('Variável não encontrada: ' + b.variableId);
    if (b.field === 'fill' || b.field === 'stroke') {
      var key = b.field === 'fill' ? 'fills' : 'strokes';
      n[key] = [figma.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', v)];
    } else {
      n.setBoundVariable(b.field, v);
    }
  }
}

async function instantiate(p) {
  var comp;
  if (p.componentKey) comp = await figma.importComponentByKeyAsync(p.componentKey);
  else if (p.componentId) comp = await getNode(p.componentId);
  else throw new Error('INSTANCE exige componentId ou componentKey.');
  if (comp.type === 'COMPONENT_SET') comp = comp.defaultVariant;
  if (comp.type !== 'COMPONENT') throw new Error(p.componentId + ' não é um componente.');
  return comp.createInstance();
}

var CREATORS = {
  FRAME: function () { return figma.createFrame(); },
  COMPONENT: function () { return figma.createComponent(); },
  RECTANGLE: function () { return figma.createRectangle(); },
  ELLIPSE: function () { return figma.createEllipse(); },
  LINE: function () { return figma.createLine(); },
  TEXT: function () { return figma.createText(); },
  INSTANCE: instantiate,
  SVG: function (p) {
    if (!p.svg) throw new Error('SVG exige o campo "svg".');
    return figma.createNodeFromSvg(p.svg);
  }
};

async function build(p, parent) {
  checkKeys(p, CREATE_KEYS);
  if (!CREATORS[p.type]) throw new Error('Tipo inválido: ' + p.type + '. Use ' + Object.keys(CREATORS).join(', '));
  var n = await CREATORS[p.type](p);
  try {
    if (n.type === 'TEXT') { await figma.loadFontAsync(DEFAULT_FONT); n.fontName = DEFAULT_FONT; }
    p = Object.assign({}, p);
    if (p.layoutMode && p.layoutMode !== 'NONE') { // sem medida explícita, ajusta ao conteúdo
      if (p.width === undefined && !p.sizingHorizontal) p.sizingHorizontal = 'HUG';
      if (p.height === undefined && !p.sizingVertical) p.sizingVertical = 'HUG';
    }
    if (p.type === 'LINE') { // a altura de uma linha é sempre zero
      if (p.width !== undefined) n.resize(p.width, 0);
      delete p.width; delete p.height;
    }
    parent.appendChild(n);
    await applyProps(n, p);
    if (p.children && p.children.length) {
      if (p.type !== 'FRAME' && p.type !== 'COMPONENT') throw new Error(p.type + ' não aceita children.');
      for (var c of p.children) await build(c, n);
    }
  } catch (e) {
    if (!n.removed) n.remove();
    throw e;
  }
  return n;
}

function parseValue(type, raw, byName) {
  var ref = /^\{(.+)\}$/.exec(raw);
  if (ref) {
    var target = byName[ref[1]];
    if (!target) throw new Error('Variável de referência não encontrada: ' + ref[1]);
    return figma.variables.createVariableAlias(target);
  }
  if (type === 'COLOR') return parseHex(raw);
  if (type === 'FLOAT') {
    var f = Number(raw);
    if (String(raw).trim() === '' || !isFinite(f)) throw new Error('Número inválido: ' + raw);
    return f;
  }
  if (type === 'BOOLEAN') {
    if (raw !== 'true' && raw !== 'false') throw new Error('Booleano inválido: ' + raw);
    return raw === 'true';
  }
  return String(raw);
}

var WRITES = ['create_node', 'update_node', 'move_node', 'clone_node', 'delete_nodes', 'create_component', 'set_image', 'set_variables', 'create_page'];

var handlers = {
  get_document: async function () {
    return {
      name: figma.root.name, editor: figma.editorType,
      pages: figma.root.children.map(function (p) { return { id: p.id, name: p.name }; }),
      currentPage: { id: figma.currentPage.id, name: figma.currentPage.name, children: figma.currentPage.children.map(brief) }
    };
  },
  get_selection: async function (p) {
    var sel = figma.currentPage.selection;
    if (!sel.length) throw new Error('Nada selecionado no Figma. Peça ao usuário para selecionar uma camada.');
    return describeNodes(sel, p.depth);
  },
  get_node: async function (p) {
    var n = await getNode(p.nodeId);
    if (n.type === 'DOCUMENT') throw new Error('Use get_document para o documento.');
    return describeNodes([n], p.depth);
  },
  get_css: async function (p) { return css(await getSceneNode(p.nodeId), p.depth || 0); },
  find_nodes: async function (p) {
    var root = p.withinNodeId ? await getNode(p.withinNodeId) : figma.currentPage;
    if (!('findAll' in root)) throw new Error('Este nó não tem filhos.');
    var q = (p.query || '').toLowerCase();
    var all = p.types && p.types.length ? root.findAllWithCriteria({ types: p.types }) : root.findAll(function () { return true; });
    var hits = all.filter(function (n) {
      return !q || n.name.toLowerCase().indexOf(q) >= 0 || (n.type === 'TEXT' && n.characters.toLowerCase().indexOf(q) >= 0);
    });
    var limit = p.limit || 50;
    return {
      total: hits.length,
      nodes: hits.slice(0, limit).map(function (n) {
        var o = brief(n);
        o.parentId = n.parent && n.parent.id;
        if (n.type === 'TEXT') o.characters = n.characters.slice(0, 200);
        return o;
      })
    };
  },
  get_design_tokens: async function () {
    var vars = await figma.variables.getLocalVariablesAsync();
    var cols = await figma.variables.getLocalVariableCollectionsAsync();
    var ctx = { vars: {} };
    var out = { collections: [], styles: {} };
    for (var c of cols) {
      var list = [];
      for (var v of vars) {
        if (v.variableCollectionId !== c.id) continue;
        var values = {};
        for (var m of c.modes) {
          var x = v.valuesByMode[m.modeId];
          if (x && x.type === 'VARIABLE_ALIAS') x = '{' + (await variableName(x, ctx)) + '}';
          else if (x && typeof x === 'object') x = toHex(x);
          values[m.name] = x;
        }
        list.push({ id: v.id, name: v.name, type: v.resolvedType, values: values });
      }
      out.collections.push({ name: c.name, modes: c.modes.map(function (m) { return m.name; }), variables: list });
    }
    out.styles.colors = [];
    for (var s of await figma.getLocalPaintStylesAsync()) out.styles.colors.push({ id: s.id, name: s.name, paints: await paints(s.paints, ctx) });
    out.styles.text = (await figma.getLocalTextStylesAsync()).map(function (s) {
      return { id: s.id, name: s.name, font: s.fontName.family + ' ' + s.fontName.style, size: s.fontSize, lineHeight: unit(s.lineHeight), letterSpacing: unit(s.letterSpacing) };
    });
    out.styles.effects = (await figma.getLocalEffectStylesAsync()).map(function (s) { return { id: s.id, name: s.name, effects: s.effects }; });
    return out;
  },
  list_components: async function (p) {
    if (p.allPages) await figma.loadAllPagesAsync();
    var root = p.allPages ? figma.root : figma.currentPage;
    var q = (p.query || '').toLowerCase();
    return root.findAllWithCriteria({ types: ['COMPONENT', 'COMPONENT_SET'] })
      .filter(function (n) { return !(n.parent && n.parent.type === 'COMPONENT_SET') && n.name.toLowerCase().indexOf(q) >= 0; })
      .map(function (n) {
        var props = {};
        var defs = n.componentPropertyDefinitions;
        for (var k in defs) props[k] = { type: defs[k].type, default: defs[k].defaultValue, options: defs[k].variantOptions };
        return { id: n.id, name: n.name, type: n.type, description: n.description || undefined, properties: props };
      });
  },
  export: async function (p) {
    var n = p.nodeId ? await getSceneNode(p.nodeId) : figma.currentPage.selection[0];
    if (!n) throw new Error('Informe nodeId ou selecione uma camada no Figma.');
    var opts = { format: p.format };
    if (p.format === 'PNG' || p.format === 'JPG') {
      var scale = p.scale || 1;
      if (p.maxSize) scale = Math.min(2, p.maxSize / Math.max(n.width, n.height, 1));
      opts.constraint = { type: 'SCALE', value: scale };
    }
    var bytes = await n.exportAsync(opts);
    return { id: n.id, name: n.name, width: round(n.width), height: round(n.height), base64: figma.base64Encode(bytes) };
  },
  focus_nodes: async function (p) {
    var nodes = [];
    for (var id of p.nodeIds) nodes.push(await getSceneNode(id));
    if (!nodes.length) throw new Error('Informe ao menos um nó.');
    var page = nodes[0];
    while (page.type !== 'PAGE') page = page.parent;
    if (page.id !== figma.currentPage.id) await figma.setCurrentPageAsync(page);
    page.selection = nodes;
    figma.viewport.scrollAndZoomIntoView(nodes);
    return { focused: nodes.length };
  },

  create_node: async function (p) {
    var parent = await getParent(p.parentId);
    var spec = Object.assign({}, p);
    delete spec.parentId;
    if (parent.type === 'PAGE' && spec.x === undefined && spec.y === undefined) {
      spec.x = Math.round(figma.viewport.center.x);
      spec.y = Math.round(figma.viewport.center.y);
    }
    var n = await build(spec, parent);
    return (await describeNodes([n], 10)).nodes[0];
  },
  update_node: async function (p) {
    var n = await getSceneNode(p.nodeId);
    var props = Object.assign({}, p);
    delete props.nodeId;
    checkKeys(props, STYLE_KEYS);
    await applyProps(n, props);
    return (await describeNodes([n], 0)).nodes[0];
  },
  move_node: async function (p) {
    var n = await getSceneNode(p.nodeId);
    var parent = await getParent(p.parentId);
    if (p.index === undefined) parent.appendChild(n); else parent.insertChild(p.index, n);
    return brief(n);
  },
  clone_node: async function (p) {
    var n = await getSceneNode(p.nodeId);
    var c = n.clone();
    if (n.parent && c.parent !== n.parent) n.parent.appendChild(c);
    c.x = p.x === undefined ? n.x + n.width + 40 : p.x;
    c.y = p.y === undefined ? n.y : p.y;
    if (p.name) c.name = p.name;
    return brief(c);
  },
  delete_nodes: async function (p) {
    var nodes = [];
    for (var id of p.nodeIds) nodes.push(await getSceneNode(id)); // valida todos antes de apagar
    var out = nodes.map(function (n) { return { id: n.id, name: n.name }; });
    nodes.forEach(function (n) { if (!n.removed) n.remove(); });
    return { deleted: out };
  },
  create_component: async function (p) {
    return brief(figma.createComponentFromNode(await getSceneNode(p.nodeId)));
  },
  set_image: async function (p) {
    var n = await getSceneNode(p.nodeId);
    if (!('fills' in n)) throw new Error(n.type + ' não aceita preenchimento.');
    var img = figma.createImage(figma.base64Decode(p.base64));
    n.fills = [{ type: 'IMAGE', scaleMode: p.scaleMode || 'FILL', imageHash: img.hash }];
    return brief(n);
  },
  set_variables: async function (p) {
    var cols = await figma.variables.getLocalVariableCollectionsAsync();
    var col = cols.find(function (c) { return c.name === p.collection; }) || figma.variables.createVariableCollection(p.collection);
    var byName = {}, own = {};
    for (var v of await figma.variables.getLocalVariablesAsync()) {
      byName[v.name] = v;
      if (v.variableCollectionId === col.id) own[v.name] = v;
    }
    // Primeiro cria todas, para que referências funcionem em qualquer ordem.
    for (var d of p.variables) {
      if (own[d.name] && own[d.name].resolvedType !== d.type) throw new Error('"' + d.name + '" já existe com o tipo ' + own[d.name].resolvedType + '.');
      if (!own[d.name]) own[d.name] = figma.variables.createVariable(d.name, col, d.type);
      byName[d.name] = own[d.name];
    }
    for (var e of p.variables) {
      for (var val of e.values) {
        var mode = val.mode ? col.modes.find(function (m) { return m.name === val.mode; }) : { modeId: col.defaultModeId };
        var modeId = mode ? mode.modeId : col.addMode(val.mode);
        own[e.name].setValueForMode(modeId, parseValue(e.type, val.value, byName));
      }
    }
    return { collection: col.name, variables: p.variables.map(function (d) { return { id: own[d.name].id, name: d.name }; }) };
  },
  create_page: async function (p) {
    var page = figma.createPage();
    page.name = p.name;
    return { id: page.id, name: page.name };
  }
};
