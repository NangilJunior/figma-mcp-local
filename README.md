# Figma MCP local

Conecta o **Antigravity** e o **GitHub Copilot** ao Figma por `localhost`.

```
Antigravity ─┐ stdio                      HTTP em 127.0.0.1:38917
             ├──────► server/index.mjs ◄──────────────────────► plugin "MCP Local" ──► arquivo aberto
Copilot ─────┘
```

- Sem `npm install`: usa apenas o Node.js 18 ou mais novo.
- Não usa a API REST, o MCP oficial nem token de acesso do Figma.
- O servidor não faz conexões externas.

**O que continua indo para fora:** o Figma precisa acessar os próprios servidores para abrir arquivos, e o conteúdo lido pelas ferramentas é enviado ao modelo de IA da sua IDE (Google ou GitHub). Confirme se a política da empresa permite isso.

## Instalação pela extensão (sem Node.js)

A extensão usa o Node embutido no editor.

1. Baixe [`figma-mcp-local.vsix`](https://github.com/NangilJunior/figma-mcp-local/raw/main/figma-mcp-local.vsix).
2. No VS Code: Extensões > menu `...` > **Install from VSIX...** e escolha o arquivo.
3. Clique em **Figma** na barra inferior e em **1. Abrir plugin do Figma**. O caminho do `manifest.json` é copiado.
4. No **Figma Desktop**, abra um arquivo: `Plugins > Development > Import plugin from manifest...` e cole esse caminho.
5. De volta ao VS Code: **Figma > 2. Copiar código de pareamento**. Rode o plugin **MCP Local** no Figma e cole o código.
6. Para o **Antigravity**, instale nele o mesmo `.vsix`, use **3. Configurar Antigravity** e reinicie-o.

O editor com a extensão precisa ficar aberto durante o uso. Para bloquear edições, ative `figmaMcp.readOnly`.

## Instalação com Node.js (alternativa)

1. Extraia o zip em um local fixo, ex.: `C:\Users\SEU_USUARIO\figma-mcp-local`. Não rode de dentro do zip.
2. Dê dois cliques em `instalar-windows.bat`. Se arquivos `.bat` forem bloqueados, abra o terminal na pasta e rode:

   ```
   node setup.mjs --install
   ```

   Precisa do Node.js 18+. Sem permissão de administrador, baixe o **zip** do Node para Windows em nodejs.org, crie a subpasta `node` aqui e coloque o `node.exe` nela; o `.bat` o encontra sozinho.

   Isso adiciona `figma-local` às configurações do Antigravity e do Copilot, preserva os outros servidores, guarda o original em `.bak` e mostra o código de pareamento. Sem `--install`, só exibe o que deve ser colado. Acrescente `--readonly` para impedir edições no Figma.
3. No **Figma Desktop**: `Plugins > Development > Import plugin from manifest...` e escolha `plugin/manifest.json`.
4. Reinicie as IDEs.
5. Abra um arquivo no Figma, rode `Plugins > Development > MCP Local` e cole o código (só na primeira vez). Deve aparecer **Conectado**. Mantenha a janela aberta.
6. Na IDE, em modo agente, peça: *"Use figma_status e descreva o que está selecionado no Figma"*.

## Ferramentas

| Leitura | Escrita |
|---|---|
| `figma_status`, `get_document` | `create_node` (árvore completa, SVG, instâncias) |
| `get_selection`, `get_node`, `find_nodes` | `update_node`, `move_node`, `clone_node`, `delete_nodes` |
| `get_css`, `get_design_tokens`, `list_components` | `create_component`, `create_page` |
| `get_screenshot`, `export_asset`, `focus_nodes` | `set_image`, `set_variables` |

`export_asset` grava arquivos no computador, inclusive no modo somente leitura. Cada chamada de escrita pode ser desfeita com Ctrl+Z.

## Problemas comuns

| Sintoma | Solução |
|---|---|
| Plugin em "Aguardando a IDE" | Nenhuma IDE iniciou o servidor. Confira a lista de MCPs dela. |
| Node atualizado, ou pasta movida | Rode o instalador de novo: a configuração guarda os caminhos completos. |
| Copilot não mostra as ferramentas | Use o modo agente. Em contas corporativas, um administrador precisa manter ativa a política "MCP servers in Copilot". |
| Ferramentas duplicadas no Copilot | Ele leu os dois arquivos de configuração. Remova `figma-local` de um deles. |
| Antigravity antigo não lista o servidor | Em Manage MCP Servers > View raw config, cole o trecho exibido por `node setup.mjs`. |
| Erro "porta em uso por outro programa" | Defina `FIGMA_MCP_PORT` no `env` das IDEs e troque a porta em `plugin/manifest.json` e `plugin/ui.html`. |
| Figma no navegador não conecta | Use o Figma Desktop. O Chrome atual bloqueia o acesso de plugins a `localhost`. |

## Segurança

O servidor escuta só em `127.0.0.1`, exige o código de pareamento (salvo em `.figma-mcp-local\token`, na sua pasta de usuário) e recusa outras origens. Para trocar o código, apague esse arquivo, reinicie as IDEs e pareie de novo.

## Testes

`npm test` (requer Node.js) executa o servidor e o código real do plugin contra uma API do Figma simulada.
