# Figma MCP local

Conecta o **Antigravity** e o **GitHub Copilot** ao Figma por `localhost`.

Você pede no chat da IA, e ela lê ou edita o arquivo aberto no Figma Desktop.

```
Copilot / Antigravity ◄──► extensão no editor (127.0.0.1:38917) ◄──► plugin "MCP Local" ◄──► arquivo aberto no Figma
```

- **Não precisa instalar o Node.js**: a extensão usa o que já vem no editor.
- Não usa a API REST, o MCP oficial nem token de acesso do Figma.
- O servidor não faz conexões externas.

**O que continua indo para fora:** o Figma precisa acessar os próprios servidores para abrir arquivos, e o conteúdo lido pelas ferramentas é enviado ao modelo de IA da sua IDE (Google ou GitHub). Confirme se a política da empresa permite isso.

## Instalação

A extensão não está na loja do VS Code; instale pelo arquivo abaixo. Só é preciso fazer isto uma vez.

1. Baixe [`figma-mcp-local.vsix`](https://github.com/NangilJunior/figma-mcp-local/raw/main/figma-mcp-local.vsix).
2. No VS Code: Extensões > menu `...` > **Install from VSIX...** e escolha o arquivo.
3. Clique em **Figma** na barra inferior e em **1. Abrir plugin do Figma**. O caminho do `manifest.json` é copiado.
4. No **Figma Desktop**, abra um arquivo: `Plugins > Development > Import plugin from manifest...` e cole esse caminho.
5. De volta ao VS Code: **Figma > 2. Copiar código de pareamento**. Rode o plugin **MCP Local** no Figma e cole o código.
6. Para o **Antigravity**, instale nele o mesmo `.vsix`, use **3. Configurar Antigravity** e reinicie-o.

## Uso no dia a dia

1. Abra o VS Code ou o Antigravity com a extensão.
2. Abra o arquivo no **Figma Desktop**, no modo Design. No Dev Mode, a IA só consegue ler.
3. Rode `Plugins > Development > MCP Local` e espere aparecer **Conectado**. Deixe a janela aberta. O código já fica salvo.
4. No chat da IA, em **modo agente**, faça o pedido.

Exemplos:

- "Use o Figma Local para criar um card com título, descrição e um botão azul. Depois tire um screenshot e confira."
- "Crie no Figma uma tela de login mobile com e-mail, senha e botão Entrar."
- "Troque a cor dos botões da tela selecionada para #0F62FE."
- "Implemente em React a tela que selecionei no Figma."
- "Exporte os ícones selecionados em SVG para a pasta `assets` do projeto."

Se a IA errar, desfaça com Ctrl+Z no Figma. Para impedir edições, ative `figmaMcp.readOnly` nas configurações e recarregue a janela.

## Alternativa sem a extensão (exige Node.js)

Pule esta parte se você instalou a extensão.

1. Baixe o [zip do projeto](https://github.com/NangilJunior/figma-mcp-local/archive/refs/heads/main.zip) e extraia em um local fixo, ex.: `C:\Users\SEU_USUARIO\figma-mcp-local`. Não rode de dentro do zip.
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
| Plugin em "Aguardando a IDE" | Abra o editor com a extensão. Se ele já estiver aberto, recarregue a janela. |
| "Código incorreto" | Clique em **Figma > 2. Copiar código de pareamento** e cole de novo no plugin. |
| Item **Figma** não aparece na barra | Confira em Extensões se **Figma MCP Local** está instalada e ativada. |
| "Install from VSIX" bloqueado | A empresa só permite extensões aprovadas. Peça a liberação ao TI. |
| Instalação com Node parou após atualizar o Node ou mover a pasta | Rode o instalador de novo: a configuração guarda os caminhos completos. |
| Copilot não mostra as ferramentas | Use o modo agente. Em contas corporativas, um administrador precisa manter ativa a política "MCP servers in Copilot". |
| Ferramentas duplicadas no Copilot | Há mais de uma instalação ativa. Com a extensão, remova `figma-local` do `mcp.json` do VS Code e de `.copilot\mcp-config.json`. |
| Antigravity antigo não lista o servidor | Em Manage MCP Servers > View raw config, copie o bloco `figma-local` de `.gemini\config\mcp_config.json`, na sua pasta de usuário. |
| Erro "porta em uso por outro programa" | Feche o programa que usa a porta 38917 e recarregue a janela do editor. |
| Figma no navegador não conecta | Use o Figma Desktop. O Chrome atual bloqueia o acesso de plugins a `localhost`. |

## Segurança

O servidor escuta só em `127.0.0.1`, exige o código de pareamento (salvo em `.figma-mcp-local\token`, na sua pasta de usuário) e recusa outras origens. Para trocar o código, apague esse arquivo, reinicie os editores, pareie de novo e, no Antigravity, repita a opção **3. Configurar Antigravity**.

## Testes

`npm test` (requer Node.js) executa o servidor e o código real do plugin contra uma API do Figma simulada.
