// Definição das ferramentas MCP. Os schemas evitam uniões, $ref e recursão, porque o
// Gemini (Antigravity) aceita apenas um subconjunto de JSON Schema.
import fs from 'node:fs/promises';
import path from 'node:path';

const str = (description, extra) => ({ type: 'string', description, ...extra });
const num = (description) => ({ type: 'number', description });
const bool = (description) => ({ type: 'boolean', description });
const arr = (items, description) => ({ type: 'array', items, description });
const NODE = str('ID do nó, ex.: "12:34". Também aceita uma URL do Figma com node-id.');

const STYLE = {
  name: str('Nome da camada'),
  x: num('Posição X relativa ao pai'),
  y: num('Posição Y relativa ao pai'),
  width: num('Largura em px'),
  height: num('Altura em px'),
  rotation: num('Rotação em graus'),
  opacity: num('0 a 1'),
  visible: bool('Visibilidade'),
  fill: str('Cor sólida "#RRGGBB" ou "#RRGGBBAA", ou "none" para remover'),
  stroke: str('Cor da borda em hex, ou "none"'),
  strokeWeight: num('Espessura da borda'),
  strokeAlign: str('Alinhamento da borda', { enum: ['INSIDE', 'OUTSIDE', 'CENTER'] }),
  cornerRadius: num('Raio único dos cantos'),
  cornerRadii: arr({ type: 'number' }, 'Quatro raios: [sup-esq, sup-dir, inf-dir, inf-esq]'),
  shadow: {
    type: 'object',
    description: 'Sombra projetada; substitui os efeitos atuais',
    properties: { color: str('Hex com alfa, ex.: "#00000026"'), x: num('Deslocamento X'), y: num('Deslocamento Y'), blur: num('Desfoque'), spread: num('Expansão') },
  },
  clipsContent: bool('Recortar conteúdo do frame'),
  layoutMode: str('Auto layout do frame', { enum: ['NONE', 'HORIZONTAL', 'VERTICAL'] }),
  layoutWrap: str('Quebra de linha (somente HORIZONTAL)', { enum: ['NO_WRAP', 'WRAP'] }),
  gap: num('Espaço entre itens do auto layout'),
  padding: arr({ type: 'number' }, 'Quatro valores: [topo, direita, base, esquerda]'),
  primaryAlign: str('Alinhamento no eixo principal', { enum: ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN'] }),
  counterAlign: str('Alinhamento no eixo cruzado', { enum: ['MIN', 'CENTER', 'MAX', 'BASELINE'] }),
  sizingHorizontal: str('FILL exige pai com auto layout; HUG exige auto layout ou texto', { enum: ['FIXED', 'HUG', 'FILL'] }),
  sizingVertical: str('Igual ao horizontal, para a altura', { enum: ['FIXED', 'HUG', 'FILL'] }),
  layoutPositioning: str('ABSOLUTE tira o nó do fluxo do auto layout', { enum: ['AUTO', 'ABSOLUTE'] }),
  characters: str('Conteúdo (somente TEXT)'),
  fontFamily: str('Família da fonte (somente TEXT)'),
  fontStyle: str('Estilo da fonte, ex.: "Regular", "Semi Bold"'),
  fontSize: num('Tamanho da fonte'),
  lineHeight: num('Altura da linha em px'),
  letterSpacing: num('Espaçamento entre letras em px'),
  textAlign: str('Alinhamento do texto', { enum: ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'] }),
  fillStyleId: str('ID de um estilo de cor'),
  textStyleId: str('ID de um estilo de texto'),
  variables: arr({
    type: 'object',
    properties: {
      field: str('"fill", "stroke" ou um campo do Figma: itemSpacing, paddingLeft, topLeftRadius, width, opacity, fontSize...'),
      variableId: str('ID obtido em get_design_tokens'),
    },
    required: ['field', 'variableId'],
  }, 'Vincula variáveis (tokens) a propriedades'),
};

const FORMATS = { png: 'PNG', jpg: 'JPG', svg: 'SVG', pdf: 'PDF' };

const read = (name, description, properties = {}, required = [], run) =>
  ({ name, description, properties, required, run, write: false });
const write = (name, description, properties = {}, required = [], run, destructive = false) =>
  ({ name, description, properties, required, run, write: true, destructive });

export const tools = [
  read('figma_status', 'Lista os arquivos do Figma conectados. Use primeiro, ou quando outra ferramenta falhar por conexão.', {}, [],
    (_a, call) => call('__status')),
  read('get_document', 'Nome do arquivo, páginas, página atual e seus frames de primeiro nível.'),
  read('get_selection', 'Design detalhado do que o usuário selecionou no Figma: layout, cores, textos, tokens e componentes.',
    { depth: num('Níveis de filhos a incluir. Padrão 4') }),
  read('get_node', 'Design detalhado de um nó. Combine com get_screenshot ao implementar uma tela.',
    { nodeId: NODE, depth: num('Níveis de filhos a incluir. Padrão 4') }, ['nodeId']),
  read('get_css', 'CSS gerado pelo Figma para um nó e, opcionalmente, seus filhos.',
    { nodeId: NODE, depth: num('Níveis de filhos. Padrão 0') }, ['nodeId']),
  read('find_nodes', 'Busca nós por nome, texto ou tipo na página atual ou dentro de um nó.', {
    query: str('Trecho do nome ou do texto, sem diferenciar maiúsculas'),
    types: arr({ type: 'string' }, 'Tipos do Figma: FRAME, TEXT, INSTANCE, COMPONENT, COMPONENT_SET, RECTANGLE, VECTOR...'),
    withinNodeId: str('Limita a busca a este nó ou página'),
    limit: num('Máximo de resultados. Padrão 50'),
  }),
  read('get_design_tokens', 'Variáveis (com modos e valores) e estilos locais de cor, texto e efeito.'),
  read('list_components', 'Componentes e conjuntos de variantes locais, com suas propriedades.', {
    allPages: bool('Procura em todas as páginas; pode ser lento. Padrão: página atual'),
    query: str('Filtra pelo nome'),
  }),
  read('get_screenshot', 'Imagem PNG de um nó, ou da seleção se nodeId for omitido.', {
    nodeId: NODE, maxSize: num('Maior lado em px. Padrão 1200, máximo 4096'),
  }, [], async (a, call) => {
    const r = await call('export', { nodeId: a.nodeId, format: 'PNG', maxSize: Math.min(a.maxSize || 1200, 4096) });
    return { content: [
      { type: 'image', data: r.base64, mimeType: 'image/png' },
      { type: 'text', text: `${r.name} (${r.id}), ${r.width}x${r.height}px no Figma` },
    ] };
  }),
  read('export_asset', 'Exporta um nó para um arquivo local (.svg, .png, .jpg ou .pdf, conforme a extensão).', {
    nodeId: NODE,
    path: str('Caminho ABSOLUTO do arquivo de destino'),
    scale: num('Escala para png/jpg. Padrão 1'),
    overwrite: bool('Permite substituir um arquivo existente. Padrão false'),
  }, ['nodeId', 'path'], async (a, call) => {
    if (!path.isAbsolute(a.path)) throw new Error('"path" precisa ser absoluto.');
    const format = FORMATS[path.extname(a.path).slice(1).toLowerCase()];
    if (!format) throw new Error('Extensão não suportada. Use .svg, .png, .jpg ou .pdf.');
    const r = await call('export', { nodeId: a.nodeId, format, scale: a.scale });
    const data = Buffer.from(r.base64, 'base64');
    await fs.mkdir(path.dirname(a.path), { recursive: true });
    try {
      await fs.writeFile(a.path, data, { flag: a.overwrite ? 'w' : 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`O arquivo já existe: ${a.path}. Use overwrite=true para substituir.`);
      throw e;
    }
    return { saved: a.path, bytes: data.length, node: r.name };
  }),

  write('create_node', 'Cria um nó e, opcionalmente, toda a sua árvore em "children". Prefira auto layout e criar uma seção inteira por chamada. Se algo falhar, nada é mantido.', {
    type: str('Tipo do nó', { enum: ['FRAME', 'COMPONENT', 'RECTANGLE', 'ELLIPSE', 'LINE', 'TEXT', 'SVG', 'INSTANCE'] }),
    parentId: str('ID do pai. Padrão: página atual'),
    svg: str('Código SVG (somente type=SVG)'),
    componentId: str('ID do componente local (somente type=INSTANCE)'),
    componentKey: str('Chave de componente de biblioteca publicada (somente type=INSTANCE)'),
    properties: { type: 'object', description: 'Propriedades da instância, ex.: {"Size":"Large","Label#1:0":"Salvar"}' },
    ...STYLE,
    children: arr({ type: 'object' }, 'Filhos: objetos com "type" e os mesmos campos desta ferramenta, exceto parentId. Podem ter children.'),
  }, ['type']),
  write('update_node', 'Altera propriedades de um nó existente. Só os campos informados mudam.', {
    nodeId: NODE,
    properties: { type: 'object', description: 'Propriedades de componente (somente INSTANCE)' },
    ...STYLE,
  }, ['nodeId']),
  write('move_node', 'Move um nó para outro pai ou muda a sua ordem entre as camadas.', {
    nodeId: NODE, parentId: str('ID do novo pai'), index: num('Posição entre os filhos; 0 = mais ao fundo. Padrão: topo'),
  }, ['nodeId', 'parentId']),
  write('clone_node', 'Duplica um nó no mesmo pai.', { nodeId: NODE, x: num('X da cópia'), y: num('Y da cópia'), name: str('Nome da cópia') }, ['nodeId']),
  write('delete_nodes', 'Apaga nós. O usuário pode desfazer com Ctrl+Z.', { nodeIds: arr({ type: 'string' }, 'IDs a apagar') }, ['nodeIds'], undefined, true),
  write('create_component', 'Transforma um nó existente em componente.', { nodeId: NODE }, ['nodeId']),
  write('set_image', 'Preenche um nó com uma imagem local PNG, JPG ou GIF.', {
    nodeId: NODE,
    path: str('Caminho ABSOLUTO da imagem'),
    scaleMode: str('Ajuste. Padrão FILL', { enum: ['FILL', 'FIT', 'CROP', 'TILE'] }),
  }, ['nodeId', 'path'], async (a, call) => {
    if (!path.isAbsolute(a.path)) throw new Error('"path" precisa ser absoluto.');
    const data = await fs.readFile(a.path);
    const magic = data.subarray(0, 4).toString('hex');
    if (!(magic === '89504e47' || magic.startsWith('ffd8ff') || magic === '47494638')) throw new Error('O arquivo não é PNG, JPG ou GIF.');
    return call('set_image', { nodeId: a.nodeId, scaleMode: a.scaleMode, base64: data.toString('base64') });
  }),
  write('set_variables', 'Cria ou atualiza variáveis (design tokens). A coleção e os modos são criados se não existirem.', {
    collection: str('Nome da coleção'),
    variables: arr({
      type: 'object',
      properties: {
        name: str('Nome, ex.: "color/primary"'),
        type: str('Tipo', { enum: ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN'] }),
        values: arr({
          type: 'object',
          properties: {
            mode: str('Nome do modo. Omita para usar o modo padrão'),
            value: str('Valor como texto: "#0F62FE", "16", "true"; ou "{nome/da/variavel}" para apontar para outra'),
          },
          required: ['value'],
        }, 'Valor por modo'),
      },
      required: ['name', 'type', 'values'],
    }, 'Variáveis'),
  }, ['collection', 'variables']),
  write('create_page', 'Cria uma página no arquivo.', { name: str('Nome da página') }, ['name']),
  read('focus_nodes', 'Seleciona nós e centraliza a tela do Figma neles, para mostrar algo ao usuário.',
    { nodeIds: arr({ type: 'string' }, 'IDs a destacar') }, ['nodeIds']),
];

const FILE = str('Nome ou sessionId do arquivo. Só é necessário com mais de um arquivo conectado.');

export function describe(t) {
  return {
    name: t.name,
    description: t.description,
    inputSchema: { type: 'object', properties: t.name === 'figma_status' ? {} : { ...t.properties, file: FILE }, required: t.required },
    annotations: { readOnlyHint: !t.write && t.name !== 'export_asset', destructiveHint: Boolean(t.destructive), openWorldHint: false },
  };
}

export async function runTool(t, args, hub) {
  const { file, ...a } = args;
  for (const k of t.required) if (a[k] === undefined) throw new Error(`Falta o parâmetro obrigatório "${k}".`);
  for (const k of Object.keys(a)) if (!(k in t.properties)) throw new Error(`Parâmetro desconhecido "${k}". Aceitos: ${Object.keys(t.properties).join(', ')}.`);
  const call = (method, params) => hub.call(method, params, file);
  const out = t.run ? await t.run(a, call) : await call(t.name, a);
  return out?.content ? out : { content: [{ type: 'text', text: JSON.stringify(out) }] };
}
