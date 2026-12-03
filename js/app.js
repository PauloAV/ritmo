// Telas do Ritmo. História 1: entrar/cadastrar, meus boards e o board com as colunas.
// História 2: código de convite, entrar no board por código e lista de membros.
// História 3: cartões, mover entre colunas (botões ← →), desfazer e histórico de movimentos.
// História 4: limite de WIP e política por coluna, justificativa ao passar do limite e lista para o SM.
// História 5: Lead Time, Cycle Time e Throughput do período escolhido, com o valor de cada cartão.
// História 6: Sprints (datas e cartões escolhidos) e o burndown de cada uma, em SVG feito à mão.
// História 7: CFD do período das métricas (áreas empilhadas em SVG), com tabela e "Baixar CSV".
// História 8: previsão de entrega por Monte Carlo (50%, 85% e 95%), com a semente do sorteio na tela.
// História 9: "E se…?": tirar ou acrescentar cartões só na simulação e a chance até uma data-alvo.
// História 10: cartão envelhecendo: idade e cor no cartão e a lista "Cartões em risco" no topo do quadro.
// Redesign: abas "Board" e "Métricas e previsão" e painéis (<dialog>) para o cartão, a coluna, o convite
// e o cartão novo. Só a tela mudou: as regras (regras.js) e o banco são os mesmos.
// Segurança: texto digitado pelo usuário entra na página só por textContent (nunca innerHTML),
// para ninguém conseguir injetar HTML ou script pelo nome de um board ou coluna.
import { supabase } from './supabase.js';
import {
  situacaoWip, validarMovimento, lerLimiteWip, lerPolitica, passagensDeWip,
  validarCredenciais, validarCadastro, traduzirErroAuth,
  validarNome, moverColunaNaOrdem, podeArquivarColuna, proximaPosicao, colunasQueMudaram,
  normalizarCodigo, validarCodigoConvite, nomesDosMembros,
  validarCartao, colunaVizinha, montarHistorico, movimentoParaDesfazer,
  metricasDoFluxo, formatarDias, formatarDataHora, periodoPadrao, validarPeriodo,
  validarSprint, burndown, diaEmSaoPaulo,
  cfd, cfdParaCsv,
  criarSorteio, throughputDiario, contarRestantes, preverEntrega, SIMULACOES_PADRAO, TETO_DE_DIAS,
  iniciaisDoNome,
  cartoesRestantes, restantesDoCenario, chanceAteData,
  envelhecimento, cartoesEmRisco,
  resumoDoBoard,
  CHAVE_TEMA,
} from './regras.js';

// Campos do board que as telas usam (o código de convite aparece no board, história 2).
const CAMPOS_BOARD = 'id, nome, codigo_convite';

const $ = (seletor) => document.querySelector(seletor);

// ---------- Tema escuro ----------
// O tema da abertura já foi escolhido pelo script do <head> (index.html), com a regra temaInicial.
// Aqui fica só o botão: troca o tema, salva a escolha e atualiza o aria-pressed.

/** Cor da barra do navegador no celular: a mesma do cabeçalho de cada tema. */
const COR_DA_BARRA = { claro: '#3b2f8f', escuro: '#000000' };

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  $('#trocar-tema').setAttribute('aria-pressed', String(tema === 'escuro'));
  $('meta[name="theme-color"]').content = COR_DA_BARRA[tema];
}

$('#trocar-tema').addEventListener('click', () => {
  const novo = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
  aplicarTema(novo);
  try { localStorage.setItem(CHAVE_TEMA, novo); } catch { /* sem localStorage: vale só até fechar a página */ }
});

aplicarTema(document.documentElement.dataset.tema || 'claro');

// ---------- Utilidades ----------

/**
 * Mostra só a tela pedida e esconde as outras.
 * Se a pessoa veio de outra tela, o foco vai para o título (h2) da tela nova: quem usa teclado
 * continua dali, e o leitor de tela anuncia a mudança. Ao abrir a página, o foco não é movido.
 */
function mostrarTela(id) {
  const telas = [...document.querySelectorAll('.tela')];
  const veioDeOutraTela = telas.some((tela) => !tela.hidden && tela.id !== id);
  for (const tela of telas) {
    tela.hidden = tela.id !== id;
  }
  document.body.dataset.tela = id; // o CSS usa para esconder o slogan dentro do board
  mostrarMensagem('');
  if (veioDeOutraTela) $(`#${id} h2`).focus();
}

/**
 * Mensagem de erro ou aviso. Com um painel aberto, ela aparece dentro dele (.erro-painel): o resto
 * da página fica atrás do painel e a pessoa não veria o aviso do topo. Sem painel, vai para o topo.
 */
function mostrarMensagem(texto) {
  for (const lugar of document.querySelectorAll('.erro-painel, #status')) lugar.textContent = '';
  const painelAberto = [...document.querySelectorAll('.painel-lateral[open]')].at(-1);
  // Na tela Entrar, o erro fica dentro do formulário (#erro-entrar): o topo da página é o painel índigo.
  const lugarDaTela = $('#tela-entrar').hidden ? $('#status') : $('#erro-entrar');
  const lugar = painelAberto?.querySelector('.erro-painel') ?? lugarDaTela;
  lugar.textContent = texto;
}

// ---------- Painéis (<dialog>) ----------
// showModal(): o foco fica preso dentro do painel, a tecla Esc fecha e o resto da página fica inerte.

/** Abre o painel. Se já estava aberto (ex.: redesenho depois de mover), só continua aberto. */
function abrirPainel(id) {
  const painel = $(`#${id}`);
  if (!painel.open) painel.showModal();
  mostrarMensagem('');
}

/** Fecha o painel (o foco volta para quem abriu: ver o listener "close" abaixo). */
function fecharPainel(id) {
  const painel = $(`#${id}`);
  if (painel.open) painel.close();
}

// Botões "Fechar" e "Cancelar" (data-fechar) fecham o painel em que estão.
for (const botao of document.querySelectorAll('[data-fechar]')) {
  botao.addEventListener('click', () => botao.closest('dialog').close());
}

// Clicar no fundo escuro, fora do painel, também fecha. O clique no fundo chega com o alvo sendo o
// próprio <dialog>, mas o clique na margem de dentro do painel também; por isso conferimos se o
// ponto do clique ficou fora do retângulo do painel.
for (const painel of document.querySelectorAll('.painel-lateral')) {
  painel.addEventListener('click', (evento) => {
    if (evento.target !== painel) return;
    const r = painel.getBoundingClientRect();
    const fora = evento.clientX < r.left || evento.clientX > r.right
      || evento.clientY < r.top || evento.clientY > r.bottom;
    if (fora) painel.close();
  });
}

/**
 * Quem abriu o painel, para devolver o foco ao fechar. O quadro é redesenhado depois de cada ação,
 * e o botão original some; por isso guardamos um seletor (data-foco) e procuramos o botão novo.
 */
let focoAoFechar = null;
for (const painel of document.querySelectorAll('.painel-lateral')) {
  painel.addEventListener('close', () => {
    if (focoAoFechar) document.querySelector(focoAoFechar)?.focus();
    focoAoFechar = null;
  });
}

let ocupado = false;

/**
 * Roda uma ação do usuário (entrar, criar, renomear, mover...), uma de cada vez:
 * - ignora novos cliques enquanto a anterior não termina (evita board ou coluna duplicada);
 * - apaga a mensagem antiga antes de começar;
 * - se acontecer uma exceção inesperada (ex.: sem internet), avisa em vez de ficar muda.
 * Enquanto roda, <body aria-busy="true"> deixa TODOS os botões apagados, inclusive o Sair do
 * cabeçalho (ver style.css); assim ninguém clica num botão que seria ignorado sem aviso.
 */
async function acao(fazer) {
  if (ocupado) return;
  ocupado = true;
  document.body.setAttribute('aria-busy', 'true');
  mostrarMensagem('');
  try {
    await fazer();
  } catch {
    mostrarMensagem('Algo deu errado. Confira a sua conexão e tente de novo.');
  } finally {
    ocupado = false;
    document.body.removeAttribute('aria-busy');
  }
}

/**
 * Abre a caixa de diálogo da página (#dialogo, index.html), no lugar do prompt() e do confirm()
 * do navegador. Diferenças: tem o visual do Ritmo, mostra vários campos de uma vez e, se o valor
 * estiver errado, mostra o erro dentro da caixa e deixa a pessoa corrigir sem perder o que digitou.
 * Texto vindo do usuário (nome da coluna, política) entra só por textContent e value.
 * @param {object} opcoes
 * @param {string} opcoes.titulo
 * @param {string} [opcoes.texto] explicação acima dos campos (\n quebra a linha)
 * @param {{rotulo: string, valor?: string, multilinha?: boolean, inputmode?: string}[]} opcoes.campos
 *        lista vazia = só confirmar (como o confirm())
 * @param {string} opcoes.botaoOk texto do botão que confirma (ex.: "Renomear")
 * @param {(valores: string[]) => string[]} [opcoes.validar] devolve os erros; vazio = pode fechar
 * @returns {Promise<string[]|null>} valores digitados, na ordem dos campos; null = Cancelar ou Esc
 */
function perguntar({ titulo, texto = '', campos, botaoOk, validar = () => [] }) {
  const dialogo = $('#dialogo');
  $('#dialogo-titulo').textContent = titulo;
  $('#dialogo-texto').textContent = texto;
  $('#dialogo-texto').hidden = texto === '';
  $('#dialogo-erro').textContent = '';
  $('#dialogo-ok').textContent = botaoOk;

  const entradas = campos.map((campo) => {
    const rotulo = document.createElement('label');
    rotulo.textContent = campo.rotulo;
    const entrada = document.createElement(campo.multilinha ? 'textarea' : 'input');
    if (!campo.multilinha) entrada.type = 'text';
    entrada.value = campo.valor ?? '';
    entrada.autocomplete = 'off';
    if (campo.inputmode) entrada.inputMode = campo.inputmode;
    rotulo.append(entrada);
    return entrada;
  });
  $('#dialogo-campos').replaceChildren(...entradas.map((entrada) => entrada.parentElement));

  return new Promise((resolver) => {
    const form = $('#dialogo-form');
    const cancelar = $('#dialogo-cancelar');

    function aoConfirmar(evento) {
      evento.preventDefault();
      const valores = entradas.map((entrada) => entrada.value);
      const erros = validar(valores);
      if (erros.length > 0) {
        $('#dialogo-erro').textContent = erros.join(' '); // a caixa continua aberta
        return;
      }
      fechar(valores);
    }
    function aoCancelar(evento) {
      evento.preventDefault(); // Esc: quem fecha é o fechar(), para tirar os listeners junto
      fechar(null);
    }
    function fechar(resultado) {
      form.removeEventListener('submit', aoConfirmar);
      cancelar.removeEventListener('click', aoCancelar);
      dialogo.removeEventListener('cancel', aoCancelar);
      dialogo.close();
      resolver(resultado);
    }

    form.addEventListener('submit', aoConfirmar);
    cancelar.addEventListener('click', aoCancelar);
    dialogo.addEventListener('cancel', aoCancelar); // tecla Esc
    dialogo.showModal();
    // Foco no primeiro campo. Sem campos (excluir), o foco fica no Cancelar: Enter sem querer não exclui.
    (entradas[0] ?? cancelar).focus();
  });
}

/** Cria um botão. rotulo = texto lido pelo leitor de tela (útil quando o botão é só uma seta). */
function criarBotao(texto, rotulo, aoClicar, desativado = false) {
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.textContent = texto;
  botao.setAttribute('aria-label', rotulo);
  botao.title = rotulo;
  botao.disabled = desativado;
  botao.addEventListener('click', aoClicar);
  return botao;
}

// ---------- Tela 1: entrar ou criar conta ----------

let modoCadastro = false;

function atualizarModo() {
  $('#titulo-entrar').textContent = modoCadastro ? 'Criar conta' : 'Entrar';
  $('#campo-nome').hidden = !modoCadastro;
  $('#botao-entrar').textContent = modoCadastro ? 'Criar conta' : 'Entrar';
  $('#subtitulo-entrar').textContent = modoCadastro
    ? 'Crie sua conta para começar a usar o Ritmo.'
    : 'Acesse seus boards e acompanhe o fluxo do time.';
  $('#pergunta-modo').textContent = modoCadastro ? 'Já tem conta?' : 'Ainda não tem conta?';
  $('#trocar-modo').textContent = modoCadastro ? 'Entrar' : 'Criar uma conta';
  $('#senha').autocomplete = modoCadastro ? 'new-password' : 'current-password';
  mostrarMensagem('');
}

$('#trocar-modo').addEventListener('click', () => {
  modoCadastro = !modoCadastro;
  atualizarModo();
});

$('#form-entrar').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(entrar);
});

async function entrar() {
  const dados = { nome: $('#nome').value, email: $('#email').value.trim(), senha: $('#senha').value };

  // 1º confere no navegador (regras.js); só depois chama o Supabase.
  const erros = modoCadastro ? validarCadastro(dados) : validarCredenciais(dados);
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' '));
    return;
  }

  const { data, error } = modoCadastro
    // O nome vai em options.data.nome; o gatilho criar_perfil do banco grava em perfis.
    ? await supabase.auth.signUp({
      email: dados.email, password: dados.senha, options: { data: { nome: dados.nome.trim() } },
    })
    : await supabase.auth.signInWithPassword({ email: dados.email, password: dados.senha });

  if (error) {
    mostrarMensagem(traduzirErroAuth(error));
    return;
  }
  if (!data.session) {
    // Só acontece se "Confirm email" estiver ligado no Supabase (o README pede para desligar).
    mostrarMensagem('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.');
    return;
  }
  $('#form-entrar').reset();
  await abrirMeusBoards();
}

$('#sair').addEventListener('click', () => acao(sair));

async function sair() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    mostrarMensagem('Não foi possível sair. Tente de novo.');
  }
  // Se deu certo, quem volta para a tela de entrar é o onAuthStateChange (evento SIGNED_OUT) abaixo.
}

/** Volta para a tela de entrar (depois de sair ou se a sessão acabar). */
function voltarParaEntrar() {
  for (const painel of document.querySelectorAll('.painel-lateral[open]')) painel.close();
  $('#sair').hidden = true;
  modoCadastro = false; // quem acabou de sair quer "Entrar", não "Criar conta"
  atualizarModo();
  mostrarTela('tela-entrar');
}

// Se a sessão acabar por outro motivo (ex.: saiu em outra aba), a tela acompanha.
// O supabase-js já renova o token sozinho; este aviso cobre o caso em que a sessão é encerrada.
supabase.auth.onAuthStateChange((evento) => {
  if (evento === 'SIGNED_OUT') voltarParaEntrar();
});

// ---------- Tela 2: meus boards ----------

async function abrirMeusBoards() {
  mostrarTela('tela-boards');
  $('#sair').hidden = false;
  $('#lista-boards').replaceChildren(); // apaga a lista antiga enquanto a nova não chega

  // O RLS ("ver meus boards") faz o banco devolver só os boards de que a pessoa é membro.
  const { data: boards, error } = await supabase.from('boards').select(CAMPOS_BOARD).order('criado_em');
  if (error) {
    mostrarMensagem('Não foi possível carregar os boards.');
    return;
  }

  // Resumo de cada board (cartões, membros, em andamento e concluídos): três buscas só de leitura,
  // juntas, para todos os boards de uma vez. O RLS devolve só o que é dos boards da pessoa.
  const ids = boards.map((b) => b.id);
  const [colunas, cartoes, membros] = ids.length === 0 ? [{ data: [] }, { data: [] }, { data: [] }]
    : await Promise.all([
      supabase.from('colunas').select('id, board_id, posicao, papel').in('board_id', ids),
      supabase.from('cartoes').select('board_id, coluna_id').in('board_id', ids),
      supabase.from('membros').select('board_id, usuario_id').in('board_id', ids),
    ]);
  // Sem o resumo, a lista continua funcionando: cada board aparece só com o nome.
  const semResumo = Boolean(colunas.error || cartoes.error || membros.error);

  const lista = $('#lista-boards');
  lista.replaceChildren();
  if (boards.length === 0) {
    const vazio = document.createElement('li');
    vazio.className = 'boards-vazio';
    const titulo = document.createElement('strong');
    titulo.textContent = 'Você ainda não tem board.';
    const texto = document.createElement('span');
    texto.textContent = 'Crie o primeiro aqui embaixo ou entre no board de um colega com o código de convite.';
    vazio.append(titulo, texto);
    lista.append(vazio);
  }
  for (const board of boards) {
    const doBoard = (resposta) => resposta.data.filter((linha) => linha.board_id === board.id);
    const item = document.createElement('li');
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'azulejo-board';
    const nome = document.createElement('span');
    nome.className = 'nome-board';
    nome.textContent = board.nome; // texto do usuário: só por textContent
    botao.append(nome);
    if (!semResumo) {
      const r = resumoDoBoard({ colunas: doBoard(colunas), cartoes: doBoard(cartoes), membros: doBoard(membros) });
      const linha = (classe, texto) => {
        const span = document.createElement('span');
        span.className = classe;
        span.textContent = texto;
        return span;
      };
      botao.append(
        linha('resumo-board', `${r.cartoes} ${r.cartoes === 1 ? 'cartão' : 'cartões'} · `
          + `${r.membros} ${r.membros === 1 ? 'membro' : 'membros'}`),
        linha('contagem andamento', `${r.emAndamento} em andamento`),
        linha('contagem concluidos', `${r.concluidos} ${r.concluidos === 1 ? 'concluído' : 'concluídos'}`),
      );
    }
    botao.addEventListener('click', () => acao(() => abrirBoard(board)));
    item.append(botao);
    lista.append(item);
  }
}

$('#form-board').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(criarBoard);
});

async function criarBoard() {
  const nome = $('#nome-board-novo').value;
  const erros = validarNome(nome, 'do board');
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' '));
    return;
  }

  // O gatilho preparar_board cria as 5 colunas padrão e coloca quem criou como membro.
  const { data: board, error } = await supabase
    .from('boards').insert({ nome: nome.trim() }).select(CAMPOS_BOARD).single();
  if (error) {
    mostrarMensagem('Não foi possível criar o board.');
    return;
  }
  $('#form-board').reset();
  await abrirBoard(board);
}

$('#form-convite').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(entrarComCodigo);
});

async function entrarComCodigo() {
  const digitado = $('#codigo-convite').value;
  const erros = validarCodigoConvite(digitado);
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' '));
    return;
  }

  // entrar_no_board (schema.sql) procura o board pelo código e coloca a pessoa como membro.
  // Se ela já era membro, nada muda e o board só abre. Código que não existe: o banco recusa.
  const { data: idBoard, error } = await supabase.rpc('entrar_no_board', { p_codigo: normalizarCodigo(digitado) });
  if (error) {
    // A frase do banco para código errado é a mesma de validarCodigoConvite (teste da regra 2).
    const codigoErrado = error.message === 'Código de convite inválido.';
    mostrarMensagem(codigoErrado ? error.message : 'Não foi possível entrar no board.');
    return;
  }

  // Agora que é membro, o RLS deixa ler o board.
  const { data: board, error: erroBoard } = await supabase
    .from('boards').select(CAMPOS_BOARD).eq('id', idBoard).single();
  if (erroBoard) {
    mostrarMensagem('Você entrou no board, mas não foi possível abri-lo. Volte a Meus boards.');
    return;
  }
  $('#form-convite').reset();
  await abrirBoard(board);
}

// ---------- Tela 3: o board com as colunas ----------

let boardAtual = null;
let colunasAtuais = []; // só as ativas (sem as arquivadas), na ordem do board
let cartoesAtuais = []; // cartões do board, para contar quantos há no destino (WIP, história 4)
let perfisAtuais = []; // nomes dos membros (responsável e histórico no painel do cartão)
// Dados que as métricas usam (história 5): os mesmos que o quadro acabou de buscar, sem nova busca.
let dadosDoFluxo = { cartoes: [], movimentos: [], colunas: [] };
// Sprints do board aberto (história 6) e as ligações sprint_cartoes ({ sprint_id, cartao_id }).
let sprintsDoBoard = [];
let cartoesDasSprints = [];

async function abrirBoard(board) {
  boardAtual = board;
  // O nome entra antes de mostrar a tela: mostrarTela põe o foco neste título, e o leitor
  // de tela precisa encontrá-lo já preenchido.
  $('#nome-board').textContent = board.nome;
  mostrarAba('board'); // todo board abre no quadro
  mostrarTela('tela-board');
  $('#codigo-board').textContent = board.codigo_convite;
  $('#lista-membros').replaceChildren(); // apaga os membros do board anterior
  $('#avatares-membros').replaceChildren();
  $('#titulo-membros').textContent = 'Membros'; // e a contagem antiga também (revisão do Paulo)
  $('#chips-colunas').replaceChildren();
  $('#quadro').replaceChildren(); // o quadro do board anterior não aparece nem por um instante
  limparDestaques();
  $('#lista-passagens').replaceChildren(); // apaga as passagens do board anterior
  // Sprints e dados do board anterior não podem aparecer no novo (história 6).
  dadosDoFluxo = { cartoes: [], movimentos: [], colunas: [] };
  sprintsDoBoard = [];
  cartoesDasSprints = [];
  limparCfd(); // o CFD do board anterior também não (história 7)
  limparPrevisao(); // nem a previsão (história 8)
  tiradosESe = new Set(); // nem os cartões tirados do "E se…?" (história 9)
  limparESe();
  $('#cartoes-e-se').replaceChildren();
  idadesDosCartoes = new Map(); // nem as idades e a lista de risco (história 10)
  $('#lista-risco').replaceChildren();
  $('#resumo-risco').textContent = '';
  $('#titulo-risco').textContent = 'Cartões em risco';
  $('#sprint-escolhida').replaceChildren();
  // desenharColunas desenha também a lista de membros (desenharMembros).
  await Promise.all([desenharColunas(), desenharPassagens(), carregarSprints()]);
}

/**
 * Lista quem é membro do board (história 2), na ordem em que cada um entrou.
 * Os dados vêm de desenharColunas, que já busca membros e perfis para os cartões (história 3).
 */
function desenharMembros(membros, perfis) {
  const nomes = nomesDosMembros(membros, perfis);
  $('#titulo-membros').textContent = `Membros (${nomes.length})`;
  $('#lista-membros').replaceChildren(...nomes.map((nome) => {
    const item = document.createElement('li');
    const texto = document.createElement('span');
    texto.textContent = nome; // textContent: nome digitado pelo usuário nunca vira HTML
    item.append(criarAvatar(nome), texto);
    return item;
  }));
  // No botão "Convidar", os avatares dos 3 primeiros membros (só enfeite: aria-hidden no HTML).
  $('#avatares-membros').replaceChildren(...nomes.slice(0, 3).map((nome) => criarAvatar(nome)));
}

/**
 * Avatar redondo com as iniciais (iniciaisDoNome, regras.js). As iniciais não são lidas pelo leitor
 * de tela (aria-hidden): quem chama coloca o nome completo por perto, visível ou em .so-leitor.
 */
function criarAvatar(nome) {
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.title = nome;
  avatar.textContent = iniciaisDoNome(nome);
  return avatar;
}

$('#voltar').addEventListener('click', () => acao(abrirMeusBoards));

// Painel do convite (história 2): o código e os membros, com o botão de copiar.
$('#abrir-convite').addEventListener('click', () => {
  $('#copiado').textContent = '';
  focoAoFechar = '#abrir-convite';
  abrirPainel('painel-convite');
});

$('#copiar-codigo').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#codigo-board').textContent);
    $('#copiado').textContent = 'Código copiado.';
  } catch {
    // Sem permissão para a área de transferência (ou navegador antigo): a pessoa copia à mão.
    $('#copiado').textContent = 'Não foi possível copiar. Selecione o código e copie.';
  }
});

// ---------- Abas: "Board" e "Métricas e previsão" ----------

/** Mostra a aba pedida ('board' ou 'metricas') e esconde a outra. */
function mostrarAba(qual) {
  for (const nome of ['board', 'metricas']) {
    const ativa = nome === qual;
    $(`#aba-${nome}`).setAttribute('aria-selected', String(ativa));
    $(`#aba-${nome}`).tabIndex = ativa ? 0 : -1; // só a aba ativa entra no Tab; as setas trocam
    $(`#secao-${nome}`).hidden = !ativa;
  }
  $('#abrir-novo-cartao').hidden = qual !== 'board';
  // Os gráficos usam a largura da caixa para desenhar; com a aba escondida, ela era zero.
  if (qual === 'metricas') {
    desenharBurndown();
    desenharCfd();
  }
}

$('#aba-board').addEventListener('click', () => mostrarAba('board'));
$('#aba-metricas').addEventListener('click', () => mostrarAba('metricas'));
// Teclado: com o foco numa aba, ← e → passam para a outra (padrão de abas do WAI-ARIA).
$('.abas').addEventListener('keydown', (evento) => {
  if (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight') return;
  const proxima = $('#aba-board').getAttribute('aria-selected') === 'true' ? 'metricas' : 'board';
  mostrarAba(proxima);
  $(`#aba-${proxima}`).focus();
});

/**
 * Busca tudo o que o board mostra e desenha o quadro: colunas, cartões, o histórico de cada cartão
 * e os membros (para o nome do responsável, de quem moveu e a lista do formulário de cartão novo).
 * O RLS só devolve dados de boards de que a pessoa é membro.
 */
async function desenharColunas() {
  const [colunas, cartoes, membros] = await Promise.all([
    // Todas as colunas, inclusive as arquivadas: o histórico mostra o nome delas.
    // politica (história 4) aparece abaixo do título da coluna.
    supabase.from('colunas').select('id, nome, posicao, limite_wip, politica, papel, arquivada')
      .eq('board_id', boardAtual.id).order('posicao'),
    supabase.from('cartoes').select('id, coluna_id, titulo, pontos, responsavel_id')
      .eq('board_id', boardAtual.id).order('criado_em'),
    supabase.from('membros').select('usuario_id, entrou_em').eq('board_id', boardAtual.id),
  ]);
  if (colunas.error || cartoes.error || membros.error) {
    mostrarMensagem('Não foi possível carregar o board.');
    return;
  }
  // Movimentos e perfis dependem dos ids que acabaram de chegar, por isso vêm numa segunda busca.
  // (membros e perfis ligam em auth.users, não uma na outra, por isso não dá para buscar juntos.)
  const [movimentos, perfis] = await Promise.all([
    // movimentos não tem board_id: o cartoes!inner junta o cartão e filtra pelo board dele.
    // (Antes era .in() com a lista de ids dos cartões, que cresce com o board; revisão do PR #15.)
    supabase.from('movimentos')
      .select('id, cartao_id, de_coluna_id, para_coluna_id, movido_por, movido_em, cartoes!inner(board_id)')
      .eq('cartoes.board_id', boardAtual.id),
    supabase.from('perfis').select('id, nome').in('id', membros.data.map((m) => m.usuario_id)),
  ]);
  if (movimentos.error || perfis.error) {
    mostrarMensagem('Não foi possível carregar o board.');
    return;
  }

  colunasAtuais = colunas.data.filter((c) => !c.arquivada);
  cartoesAtuais = cartoes.data;
  perfisAtuais = perfis.data;
  dadosDoFluxo = { cartoes: cartoes.data, movimentos: movimentos.data, colunas: colunas.data };
  desenharMetricas(); // a cada movimento, as métricas acompanham
  preencherCartoesParaSprint(); // cartão novo já aparece para escolher na Sprint
  desenharBurndown(); // e o burndown também acompanha cada movimento
  desenharCfd(); // e o CFD (história 7)
  desenharPrevisao(); // e a previsão de entrega (história 8)
  desenharCartoesESe(cartoesRestantes(dadosDoFluxo)); // e o "E se…?" (história 9)
  desenharESe();
  desenharMembros(membros.data, perfis.data);
  preencherResponsaveis(perfis.data);
  const quantidadeNa = (idColuna) => cartoes.data.filter((c) => c.coluna_id === idColuna).length;

  // História 10: idade de cada cartão em andamento (usada no desenharCartao) e a lista do topo.
  // O "agora" é o relógio do navegador: a regra recebe por parâmetro, e nos testes ele é fixo.
  const envelhecendo = envelhecimento({ ...dadosDoFluxo, agora: new Date().toISOString() });
  idadesDosCartoes = new Map(envelhecendo.cartoes.map((c) => [c.id, c]));
  desenharRisco(envelhecendo);

  const quadro = $('#quadro');
  const chips = $('#chips-colunas');
  quadro.replaceChildren();
  chips.replaceChildren();
  colunasAtuais.forEach((coluna, i) => {
    const quantidade = quantidadeNa(coluna.id);
    const secao = desenharColuna(coluna, i, quantidade, cartoes.data, movimentos.data, colunas.data, perfis.data);
    quadro.append(secao);
    chips.append(desenharChip(coluna, i, quantidade, secao));
  });

  // "+ Adicionar coluna": a última "coluna" do quadro (a nova entra no fim, proximaPosicao).
  const novaColuna = document.createElement('button');
  novaColuna.type = 'button';
  novaColuna.className = 'nova-coluna';
  novaColuna.textContent = '+ Adicionar coluna';
  novaColuna.addEventListener('click', () => acao(criarColuna));
  quadro.append(novaColuna);

  // Se um painel estava aberto, ele mostra os dados novos (ex.: o cartão acabou de mudar de coluna).
  if ($('#painel-cartao').open) desenharPainelCartao();
  if ($('#painel-coluna').open) desenharPainelColuna();
}

/**
 * Cor de cada coluna: a mesma da faixa dela no CFD (CORES_CFD, na ordem do board). Assim quem
 * olha o gráfico reconhece a coluna sem procurar a legenda.
 */
function corDaColuna(posicaoNoBoard) {
  return corDaFaixa(posicaoNoBoard);
}

/** Uma coluna do quadro: título, selo de WIP, botão de configurar, política e cartões. */
function desenharColuna(coluna, i, quantidade, cartoes, movimentos, todasAsColunas, perfis) {
  const { texto, cheia, acima } = situacaoWip({ limiteWip: coluna.limite_wip }, quantidade);

  const secao = document.createElement('section');
  secao.className = 'coluna';
  secao.style.setProperty('--cor-coluna', corDaColuna(i)); // a faixa colorida em cima (style.css)
  secao.setAttribute('aria-labelledby', `titulo-coluna-${coluna.id}`);

  const topo = document.createElement('div');
  topo.className = 'topo-coluna';
  const titulo = document.createElement('h3');
  titulo.id = `titulo-coluna-${coluna.id}`;
  titulo.textContent = coluna.nome; // textContent: o nome é texto do usuário
  // Selo "2/2" (história 4): amarelo quando a coluna enche e vermelho quando passa.
  const selo = criarSeloWip(texto, cheia, acima);
  selo.title = coluna.limite_wip == null
    ? 'Cartões na coluna (sem limite de WIP)'
    : 'Cartões na coluna / limite de WIP';
  // ⋯ abre o painel da coluna: nome, WIP e política, posição e excluir.
  const configurar = criarBotaoIcone(ICONE_MAIS, `Configurar a coluna ${coluna.nome}`,
    () => abrirPainelColuna(coluna.id));
  configurar.dataset.foco = `configurar-${coluna.id}`;
  topo.append(titulo, selo, configurar);
  secao.append(topo);

  // Política de entrada (história 4), visível no topo. textContent: texto do usuário nunca vira HTML.
  if (coluna.politica) {
    const politica = document.createElement('p');
    politica.className = 'politica';
    politica.textContent = coluna.politica;
    secao.append(politica);
  }

  // Cartões da coluna (história 3).
  const lista = document.createElement('ol');
  lista.className = 'cartoes';
  lista.setAttribute('aria-label', `Cartões em ${coluna.nome}`);
  for (const cartao of cartoes.filter((c) => c.coluna_id === coluna.id)) {
    lista.append(desenharCartao(cartao, todasAsColunas, perfis));
  }
  secao.append(lista);
  if (quantidade === 0) {
    const vazia = document.createElement('p');
    vazia.className = 'coluna-vazia';
    vazia.textContent = 'Nenhum cartão aqui.';
    secao.append(vazia);
  }
  return secao;
}

/** Selo de WIP ("2/2"). A cor reforça o número; o número continua sendo a informação. */
function criarSeloWip(texto, cheia, acima) {
  const selo = document.createElement('span');
  selo.className = acima ? 'selo-wip acima' : cheia ? 'selo-wip cheia' : 'selo-wip';
  selo.textContent = texto;
  return selo;
}

/**
 * Chip da coluna (só aparece no celular, style.css): cor, nome e WIP. Tocar rola o quadro até
 * a coluna, que no celular ocupa quase a tela toda.
 */
function desenharChip(coluna, i, quantidade, secao) {
  const { texto, cheia, acima } = situacaoWip({ limiteWip: coluna.limite_wip }, quantidade);
  const chip = document.createElement('button');
  chip.type = 'button';
  const amostra = document.createElement('span');
  amostra.className = 'amostra';
  amostra.style.background = corDaColuna(i);
  const nome = document.createElement('span');
  nome.textContent = coluna.nome;
  chip.append(amostra, nome, criarSeloWip(texto, cheia, acima));
  chip.addEventListener('click', () => {
    // Quem pediu ao sistema "reduzir movimento" vai direto, sem a rolagem animada.
    const semAnimacao = matchMedia('(prefers-reduced-motion: reduce)').matches;
    secao.scrollIntoView({ behavior: semAnimacao ? 'auto' : 'smooth', block: 'nearest', inline: 'start' });
  });
  return chip;
}

/// Ícones em SVG feito à mão (traço com a cor do texto, currentColor no style.css).
// Cada ícone é uma lista de [tipo, atributos], desenhada com elementoSvg (sem innerHTML).
const ICONE_MAIS = [['circle', { cx: 3, cy: 8, r: 1.5 }], ['circle', { cx: 8, cy: 8, r: 1.5 }], ['circle', { cx: 13, cy: 8, r: 1.5 }]];
const ICONE_SETA = [['path', { d: 'M3 8h9M8.5 4.5 12 8l-3.5 3.5' }]];

/** Botão só com ícone. rotulo = o que o leitor de tela diz (e a dica do mouse). */
function criarBotaoIcone(desenho, rotulo, aoClicar, desativado = false) {
  const botao = criarBotao('', rotulo, aoClicar, desativado);
  botao.classList.add('icone');
  const svg = elementoSvg('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  svg.append(...desenho.map(([tipo, atributos]) => elementoSvg(tipo, atributos)));
  botao.append(svg);
  return botao;
}

/**
 * Um cartão: o título, os pontos e o avatar do responsável (clicar abre o painel do cartão) e a
 * seta → que manda para a próxima coluna. Todo texto do usuário entra por textContent.
 */
function desenharCartao(cartao, todasAsColunas, perfis) {
  const item = document.createElement('li');
  item.className = 'cartao';

  const abrir = document.createElement('button');
  abrir.type = 'button';
  abrir.className = 'abrir-cartao';
  abrir.dataset.foco = `cartao-${cartao.id}`;
  abrir.addEventListener('click', () => abrirPainelCartao(cartao.id));
  const titulo = document.createElement('span');
  titulo.className = 'titulo-cartao';
  titulo.textContent = cartao.titulo;
  abrir.append(titulo);

  const info = document.createElement('span');
  info.className = 'info-cartao';
  if (cartao.pontos !== null) {
    const pontos = document.createElement('span');
    pontos.className = 'pontos';
    pontos.textContent = `${cartao.pontos} pt`;
    info.append(pontos);
  }
  if (cartao.responsavel_id) {
    const nome = nomeDoResponsavel(cartao, perfis);
    const lido = document.createElement('span');
    lido.className = 'so-leitor';
    lido.textContent = `Responsável: ${nome}`;
    info.append(criarAvatar(nome), lido);
  }
  // Idade (história 10): só no cartão que já entrou no início e não está no fim. O texto diz a idade
  // e a situação; a cor do cartão (amarelo ou vermelho, style.css) só reforça.
  const idade = idadesDosCartoes.get(cartao.id);
  if (idade) {
    if (idade.situacao === 'atencao' || idade.situacao === 'risco') item.classList.add(idade.situacao);
    info.append(criarSeloIdade(idade));
  }
  if (info.childElementCount > 0) abrir.append(info);

  // Botão em vez de arrastar: funciona no celular e no teclado. As outras colunas ficam no painel.
  const direita = colunaVizinha(colunasAtuais, cartao.coluna_id, +1);
  const nomeDa = (id) => todasAsColunas.find((c) => c.id === id)?.nome;
  const avancar = criarBotaoIcone(ICONE_SETA,
    direita ? `Mover "${cartao.titulo}" para ${nomeDa(direita)}` : 'Já está na última coluna',
    () => acao(() => moverCartao(cartao, direita)), !direita);
  avancar.classList.add('avancar');

  item.append(abrir, avancar);
  return item;
}

// ---------- Cartão envelhecendo (história 10) ----------
// As contas estão em envelhecimento, situacaoDaIdade e cartoesEmRisco (regras.js), com a definição
// e o exemplo feito à mão. Aqui só desenhamos. Nada é gravado: a idade sai do histórico de movimentos.

// Idade e situação de cada cartão em andamento (id → {idade, situacao}), do último desenho do quadro.
let idadesDosCartoes = new Map();

const TEXTO_DA_SITUACAO = { atencao: 'atenção', risco: 'acima do normal' };

/** Selo "3,5 dias" no cartão, com a situação escrita quando é amarelo ou vermelho. */
function criarSeloIdade({ idade, situacao }) {
  const selo = document.createElement('span');
  selo.className = situacao ? `selo-idade ${situacao}` : 'selo-idade';
  const extra = TEXTO_DA_SITUACAO[situacao];
  selo.textContent = `${formatarDias(idade)} dias${extra ? ` · ${extra}` : ''}`;
  selo.title = 'Dias desde a primeira entrada no início do fluxo';
  return selo;
}

/** A faixa do topo do quadro: o limite normal e os cartões em risco (vermelhos primeiro). */
function desenharRisco({ limite, cartoes }) {
  const emRisco = cartoesEmRisco(cartoes);
  $('#titulo-risco').textContent = `Cartões em risco (${emRisco.length})`;
  $('#resumo-risco').textContent = limite === null
    ? 'O limite normal aparece depois do primeiro cartão concluído: ele vem do Cycle Time do time.'
    : `Normal: até ${formatarDias(limite)} dias (85% dos cartões do time ficam prontos nesse tempo). `
      + `Amarelo a partir de ${formatarDias(limite * 0.7)} dias; vermelho acima de ${formatarDias(limite)}.`;
  $('#lista-risco').replaceChildren(...emRisco.map((c) => {
    const item = document.createElement('li');
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = `cartao-risco ${c.situacao}`;
    botao.dataset.foco = `risco-${c.id}`; // ao fechar o painel, o foco volta para cá
    const titulo = document.createElement('span');
    titulo.textContent = c.titulo; // texto do usuário: só por textContent
    const quanto = document.createElement('strong');
    quanto.textContent = `${formatarDias(c.idade)} dias · ${TEXTO_DA_SITUACAO[c.situacao]}`;
    botao.append(titulo, quanto);
    botao.addEventListener('click', () => abrirPainelCartao(c.id, `risco-${c.id}`));
    item.append(botao);
    return item;
  }));
}

/** Nome do responsável do cartão (ou um aviso, se o perfil não veio). */
function nomeDoResponsavel(cartao, perfis) {
  return perfis.find((p) => p.id === cartao.responsavel_id)?.nome ?? 'Membro sem nome';
}

// ---------- Painel do cartão (história 3) ----------
// Mover para qualquer coluna, desfazer o último movimento e ler o histórico.

let cartaoAberto = null; // id do cartão que está no painel

function abrirPainelCartao(idCartao, foco = `cartao-${idCartao}`) {
  cartaoAberto = idCartao;
  focoAoFechar = `[data-foco="${foco}"]`; // a lista de risco (história 10) pede para voltar para ela
  desenharPainelCartao();
  abrirPainel('painel-cartao');
}

/** Preenche o painel com os dados mais novos do cartão (chamado também depois de cada redesenho). */
function desenharPainelCartao() {
  const cartao = cartoesAtuais.find((c) => c.id === cartaoAberto);
  if (!cartao) { // o cartão sumiu do board (não deveria acontecer: cartão não é apagado)
    fecharPainel('painel-cartao');
    return;
  }
  const { movimentos, colunas: todasAsColunas } = dadosDoFluxo;
  const doCartao = movimentos.filter((m) => m.cartao_id === cartao.id);
  const posicao = colunasAtuais.findIndex((c) => c.id === cartao.coluna_id);
  const nomeDa = (id) => todasAsColunas.find((c) => c.id === id)?.nome;

  $('#painel-cartao-titulo').textContent = cartao.titulo;
  const amostra = document.createElement('span');
  amostra.className = 'amostra';
  amostra.style.background = corDaColuna(posicao);
  const nomeColuna = document.createElement('span');
  nomeColuna.textContent = nomeDa(cartao.coluna_id) ?? '';
  $('#painel-cartao-coluna').replaceChildren(amostra, nomeColuna);

  // Pontos e responsável.
  const dado = (rotulo, valor) => {
    const caixa = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = rotulo;
    const dd = document.createElement('dd');
    dd.textContent = valor;
    caixa.append(dt, dd);
    return caixa;
  };
  $('#painel-cartao-dados').replaceChildren(
    dado('Pontos', cartao.pontos === null ? 'sem pontos' : String(cartao.pontos)),
    dado('Responsável', cartao.responsavel_id ? nomeDoResponsavel(cartao, perfisAtuais) : 'Ninguém'),
  );

  // "Mover para": uma opção por coluna ativa, com o WIP de cada uma. A atual fica desativada.
  $('#painel-cartao-destinos').replaceChildren(...colunasAtuais.map((coluna, i) => {
    const quantidade = cartoesAtuais.filter((c) => c.coluna_id === coluna.id).length;
    const { texto, cheia } = situacaoWip({ limiteWip: coluna.limite_wip }, quantidade);
    const atual = coluna.id === cartao.coluna_id;
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.disabled = atual;
    if (atual) botao.setAttribute('aria-current', 'true');
    const cor = document.createElement('span');
    cor.className = 'amostra';
    cor.style.background = corDaColuna(i);
    const nome = document.createElement('span');
    nome.className = 'nome-destino';
    nome.textContent = coluna.nome;
    const nota = document.createElement('span');
    nota.className = !atual && cheia ? 'nota-destino cheia' : 'nota-destino';
    nota.textContent = atual ? 'Está aqui' : cheia ? `${texto} no limite` : texto;
    botao.append(cor, nome, nota);
    // O WIP é conferido no moverCartao: no limite, ele pede a justificativa (história 4).
    botao.addEventListener('click', () => acao(() => moverCartao(cartao, coluna.id)));
    return botao;
  }));

  // Desfazer = movimento NOVO de volta para a coluna de origem; nada é apagado do histórico.
  const voltarPara = movimentoParaDesfazer(doCartao);
  const desfazer = $('#painel-cartao-desfazer');
  desfazer.disabled = !voltarPara;
  desfazer.textContent = voltarPara
    ? `Desfazer o último movimento (volta para ${nomeDa(voltarPara)})`
    : 'Nada para desfazer: o cartão acabou de ser criado';
  // onclick (e não addEventListener): o painel é redesenhado várias vezes e só pode haver um.
  desfazer.onclick = () => acao(() => moverCartao(cartao, voltarPara));

  // Histórico só para ler: não há botão de editar nem de apagar (e o banco também não deixa).
  const historico = montarHistorico(doCartao, todasAsColunas, perfisAtuais);
  $('#painel-cartao-historico').replaceChildren(...historico.map((h) => {
    const linha = document.createElement('li');
    const oQue = document.createElement('strong');
    oQue.textContent = h.texto;
    const quando = document.createElement('span');
    quando.textContent = `${h.quando} · ${h.quem}`;
    linha.append(oQue, quando);
    return linha;
  }));
}

/**
 * Move o cartão pela função mover_cartao do banco: ela confere o WIP, muda a coluna e grava
 * o movimento (origem, destino, data e hora, quem moveu e a justificativa), tudo junto.
 * Serve para os botões ← → e para o Desfazer (história 3).
 */
async function moverCartao(cartao, paraColuna) {
  if (!paraColuna) return;
  // Desfazer pode apontar para uma coluna que foi arquivada depois: ela não está mais no board.
  const destino = colunasAtuais.find((c) => c.id === paraColuna);
  if (!destino) {
    mostrarMensagem('A coluna de destino não existe neste board.');
    return;
  }
  // História 4: se o destino está no limite de WIP, avisa e pede a justificativa antes de mover.
  const quantidadeNoDestino = cartoesAtuais.filter((c) => c.coluna_id === paraColuna).length;
  const { pode, justificativa } = await pedirJustificativaSePreciso(destino, cartao.coluna_id, quantidadeNoDestino);
  if (!pode) return; // cancelou ou deixou a justificativa vazia: o cartão fica onde está

  const { error } = await supabase.rpc('mover_cartao', {
    p_cartao: cartao.id, p_para_coluna: paraColuna, p_justificativa: justificativa,
  });
  if (error) {
    mostrarMensagem(error.message); // a mensagem do banco já está em português (ex.: limite de WIP)
    return;
  }
  // A passagem do limite aparece na hora na lista do Scrum Master.
  await Promise.all([desenharColunas(), desenharPassagens()]);
}

/** Lista "Responsável" do formulário de cartão novo: ninguém ou um dos membros do board. */
function preencherResponsaveis(perfis) {
  const lista = $('#responsavel-novo');
  const escolhido = lista.value;
  const ninguem = document.createElement('option');
  ninguem.value = '';
  ninguem.textContent = 'Ninguém';
  const opcoes = [...perfis]
    .sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'))
    .map((p) => {
      const opcao = document.createElement('option');
      opcao.value = p.id;
      opcao.textContent = p.nome;
      return opcao;
    });
  lista.replaceChildren(ninguem, ...opcoes);
  // Mantém a escolha se a pessoa ainda estiver na lista (o quadro é redesenhado a cada ação).
  lista.value = opcoes.some((o) => o.value === escolhido) ? escolhido : '';
}

// Painel do cartão novo: abre pelo "+ Novo cartão" e diz em que coluna o cartão vai entrar.
$('#abrir-novo-cartao').addEventListener('click', () => {
  $('#novo-cartao-onde').textContent = colunasAtuais[0] ? `O cartão entra em ${colunasAtuais[0].nome}.` : '';
  focoAoFechar = '#abrir-novo-cartao';
  abrirPainel('painel-novo-cartao');
  // Com mouse, o cursor já vai para o título. No celular não: o teclado abriria cobrindo a gaveta.
  if (matchMedia('(pointer: fine)').matches) $('#titulo-cartao-novo').focus();
});

$('#form-cartao').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(criarCartao);
});

/** Cria o cartão na primeira coluna do board. O gatilho registrar_criacao grava o 1º movimento. */
async function criarCartao() {
  const titulo = $('#titulo-cartao-novo').value;
  const pontos = $('#pontos-cartao-novo').value;
  const erros = validarCartao({ titulo, pontos });
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' ')); // aparece dentro do painel (mostrarMensagem)
    return;
  }
  // Só os campos que o banco deixa mandar (grant insert): criado_em e criado_por vêm do banco.
  const { error } = await supabase.from('cartoes').insert({
    board_id: boardAtual.id,
    coluna_id: colunasAtuais[0].id, // a primeira coluna (colunasAtuais já vem na ordem do board)
    titulo: titulo.trim(),
    pontos: pontos.trim() === '' ? null : Number(pontos),
    responsavel_id: $('#responsavel-novo').value || null,
  });
  if (error) {
    mostrarMensagem('Não foi possível criar o cartão.');
    return;
  }
  $('#form-cartao').reset();
  // Redesenha antes de fechar: ao fechar, o foco volta para o "+ Novo cartão", e o cartão já está no quadro.
  await desenharColunas();
  fecharPainel('painel-novo-cartao');
}

// ---------- Painel da coluna (histórias 1 e 4) ----------
// Nome, limite de WIP e política num formulário só; posição (← →) e excluir logo abaixo.

let colunaAberta = null; // id da coluna que está no painel

function abrirPainelColuna(idColuna) {
  const coluna = colunasAtuais.find((c) => c.id === idColuna);
  colunaAberta = idColuna;
  focoAoFechar = `[data-foco="configurar-${idColuna}"]`;
  // Os campos são preenchidos só ao abrir: o redesenho depois de ← → não apaga o que foi digitado.
  $('#coluna-nome').value = coluna.nome;
  $('#coluna-wip').value = String(coluna.limite_wip ?? '');
  $('#coluna-politica').value = coluna.politica ?? '';
  desenharPainelColuna();
  abrirPainel('painel-coluna');
}

/** Título, setas de posição e o "Excluir" (desativado nas colunas com papel). */
function desenharPainelColuna() {
  const i = colunasAtuais.findIndex((c) => c.id === colunaAberta);
  if (i === -1) { // a coluna foi arquivada
    fecharPainel('painel-coluna');
    return;
  }
  const coluna = colunasAtuais[i];
  $('#painel-coluna-titulo').textContent = `Coluna ${coluna.nome}`;
  $('#coluna-esquerda').disabled = i === 0;
  $('#coluna-esquerda').setAttribute('aria-label', `Mover ${coluna.nome} uma posição para trás`);
  $('#coluna-direita').disabled = i === colunasAtuais.length - 1;
  $('#coluna-direita').setAttribute('aria-label', `Mover ${coluna.nome} uma posição para frente`);
  // Colunas com papel (início/fim das métricas) não podem ser excluídas: o botão já vem desativado,
  // com o motivo escrito embaixo (o title de botão desativado nem sempre aparece no navegador).
  $('#coluna-excluir').disabled = Boolean(coluna.papel);
  $('#coluna-motivo').textContent = coluna.papel === 'inicio'
    ? 'Início do fluxo nas métricas: não pode ser excluída.'
    : coluna.papel === 'fim' ? 'Fim do fluxo nas métricas: não pode ser excluída.' : '';
}

$('#form-painel-coluna').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(salvarColuna);
});
$('#coluna-esquerda').addEventListener('click', () => acao(() => reordenarColuna(colunaAberta, -1)));
$('#coluna-direita').addEventListener('click', () => acao(() => reordenarColuna(colunaAberta, +1)));
$('#coluna-excluir').addEventListener('click', () => {
  const coluna = colunasAtuais.find((c) => c.id === colunaAberta);
  const quantidade = cartoesAtuais.filter((c) => c.coluna_id === colunaAberta).length;
  acao(() => excluirColuna(coluna, quantidade));
});

/** Grava nome, limite de WIP e política de uma vez (antes eram "Renomear" e "WIP e política"). */
async function salvarColuna() {
  const nome = $('#coluna-nome').value;
  const { limite, erros: errosDoWip } = lerLimiteWip($('#coluna-wip').value);
  const erros = [...validarNome(nome, 'da coluna'), ...errosDoWip];
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' ')); // aparece dentro do painel, e o que foi digitado continua lá
    return;
  }
  const { error } = await supabase.from('colunas')
    .update({ nome: nome.trim(), limite_wip: limite, politica: lerPolitica($('#coluna-politica').value) })
    .eq('id', colunaAberta);
  if (error) {
    mostrarMensagem('Não foi possível salvar a coluna.');
    return;
  }
  // Redesenha antes de fechar: o foco volta para o ⋯ da coluna, e esse botão é recriado no redesenho.
  await desenharColunas();
  fecharPainel('painel-coluna');
}

/**
 * Antes de mover um cartão (história 4): se a coluna de destino está no limite de WIP, avisa e
 * pede a justificativa. Quem chama é o moverCartao (história 3), que depois manda a justificativa para a
 * mover_cartao (p_justificativa). O banco confere de novo, porque pode ter entrado outro cartão.
 * @param {{id: string, nome: string, limite_wip: number|null, politica: string|null}} destino
 * @param {string} deColunaId coluna onde o cartão está agora
 * @param {number} quantidadeNoDestino cartões que já estão no destino
 * @returns {Promise<{pode: boolean, justificativa: string|null}>} pode = false quando a pessoa desistiu
 */
async function pedirJustificativaSePreciso(destino, deColunaId, quantidadeNoDestino) {
  const paraColuna = { id: destino.id, limiteWip: destino.limite_wip };
  const { cheia, texto } = situacaoWip(paraColuna, quantidadeNoDestino);
  if (!cheia) return { pode: true, justificativa: null }; // cabe (ou não tem limite): não pergunta nada

  const politica = destino.politica ? `\nPolítica da coluna: ${destino.politica}` : '';
  // validarMovimento (regras.js) é a mesma regra da mover_cartao: justificativa vazia ou só com
  // espaços não passa. O erro aparece na caixa, e a pessoa pode escrever ou cancelar.
  const valores = await perguntar({
    titulo: 'Coluna no limite de WIP',
    texto: `A coluna "${destino.nome}" está no limite de WIP (${texto}).${politica}`,
    campos: [{ rotulo: 'Para mover mesmo assim, escreva a justificativa (o Scrum Master vai ver)', multilinha: true }],
    botaoOk: 'Mover mesmo assim',
    validar: ([justificativa]) => validarMovimento({ deColunaId, paraColuna, quantidadeNoDestino, justificativa }),
  });
  if (valores === null) return { pode: false, justificativa: null }; // Cancelar
  return { pode: true, justificativa: valores[0].trim() };
}

/**
 * Passagens do limite de WIP, para o Scrum Master (história 4): movimentos com justificativa.
 * movimentos não tem board_id; o cartoes!inner junta o cartão e filtra pelo board dele.
 * As colunas vêm inclusive as arquivadas, porque o histórico pode ter passado por elas.
 */
async function desenharPassagens() {
  const [movimentos, colunas] = await Promise.all([
    supabase.from('movimentos')
      .select('id, de_coluna_id, para_coluna_id, movido_por, movido_em, justificativa, cartoes!inner(titulo, board_id)')
      .eq('cartoes.board_id', boardAtual.id).not('justificativa', 'is', null),
    supabase.from('colunas').select('id, nome').eq('board_id', boardAtual.id),
  ]);
  if (movimentos.error || colunas.error) {
    mostrarMensagem('Não foi possível carregar as passagens do limite de WIP.');
    return;
  }
  const idsPessoas = [...new Set(movimentos.data.map((m) => m.movido_por))];
  const perfis = await supabase.from('perfis').select('id, nome').in('id', idsPessoas);
  if (perfis.error) {
    mostrarMensagem('Não foi possível carregar as passagens do limite de WIP.');
    return;
  }

  const passagens = passagensDeWip(movimentos.data, colunas.data, perfis.data);
  const lista = $('#lista-passagens');
  if (passagens.length === 0) {
    const vazio = document.createElement('li');
    vazio.textContent = 'Nenhum cartão passou do limite de WIP neste board.';
    lista.replaceChildren(vazio);
    return;
  }
  // textContent em tudo: título, nomes e justificativa foram digitados por usuários.
  lista.replaceChildren(...passagens.map((p) => {
    const item = document.createElement('li');
    const texto = document.createElement('div');
    const oQue = document.createElement('p');
    const cartao = document.createElement('strong');
    cartao.textContent = p.cartao;
    oQue.append(cartao, ` foi de ${p.de} para ${p.para}`);
    const detalhes = document.createElement('p');
    detalhes.className = 'resumo-apagado';
    detalhes.textContent = `${p.quando} · ${p.quem} · Justificativa: ${p.justificativa}`;
    texto.append(oQue, detalhes);
    item.append(texto);
    return item;
  }));
}

async function reordenarColuna(idColuna, direcao) {
  // regras.js calcula a nova ordem e quais colunas mudaram; aqui só gravamos essas.
  // (Ainda são updates separados; uma função no banco que grave tudo de uma vez fica para a Sprint 2.)
  const novaOrdem = moverColunaNaOrdem(colunasAtuais, idColuna, direcao);
  const mudaram = colunasQueMudaram(colunasAtuais, novaOrdem);
  const resultados = await Promise.all(
    mudaram.map((c) => supabase.from('colunas').update({ posicao: c.posicao }).eq('id', c.id)),
  );
  if (resultados.some((r) => r.error)) {
    mostrarMensagem('Não foi possível mudar a ordem das colunas.');
  }
  await desenharColunas();
}

async function excluirColuna(coluna, quantidadeCartoes) {
  const erros = podeArquivarColuna({ quantidadeCartoes, papel: coluna.papel });
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' '));
    return;
  }
  const confirmou = await perguntar({
    titulo: `Excluir a coluna "${coluna.nome}"?`,
    texto: 'O histórico dos cartões que passaram por ela continua guardado.',
    campos: [],
    botaoOk: 'Excluir',
  });
  if (confirmou === null) return; // Cancelar
  // arquivar_coluna confere de novo no banco (pode ter entrado um cartão nesse meio-tempo).
  const { error } = await supabase.rpc('arquivar_coluna', { p_coluna: coluna.id });
  if (error) {
    mostrarMensagem(error.message); // a mensagem do banco já está em português
    return;
  }
  await desenharColunas();
}

/** "+ Adicionar coluna" (fim do quadro): pede o nome na caixa de diálogo e cria a coluna no fim. */
async function criarColuna() {
  const valores = await perguntar({
    titulo: 'Nova coluna',
    texto: 'A coluna entra no fim do board.',
    campos: [{ rotulo: 'Nome da coluna' }],
    botaoOk: 'Adicionar coluna',
    validar: ([nome]) => validarNome(nome, 'da coluna'), // o erro aparece dentro da caixa
  });
  if (valores === null) return; // Cancelar
  const [nome] = valores;
  // A coluna nova entra no fim (proximaPosicao, em regras.js).
  const { error } = await supabase.from('colunas')
    .insert({ board_id: boardAtual.id, nome: nome.trim(), posicao: proximaPosicao(colunasAtuais) });
  if (error) {
    mostrarMensagem('Não foi possível criar a coluna.');
    return;
  }
  await desenharColunas();
}

// ---------- Métricas do fluxo (história 5) ----------
// As contas estão em metricasDoFluxo (regras.js), com as definições e os testes.
// Aqui só lemos o período escolhido e desenhamos as tabelas. Não há busca nova no banco:
// os dados são os que o quadro acabou de buscar (dadosDoFluxo).

// Ao abrir a página, o período são as últimas 4 semanas (periodoPadrao).
{
  const { de, ate } = periodoPadrao(new Date().toISOString());
  $('#metricas-de').value = de;
  $('#metricas-ate').value = ate;
}
$('#metricas-de').addEventListener('change', desenharMetricas);
$('#metricas-ate').addEventListener('change', desenharMetricas);

/** Desenha médias, o valor de cada cartão e o throughput por semana do período escolhido. */
function desenharMetricas() {
  const de = $('#metricas-de').value;
  const ate = $('#metricas-ate').value;
  const resumo = $('#resumo-metricas');
  const erroNoPeriodo = validarPeriodo(de, ate); // a mesma conferência que a metricasDoFluxo faz
  if (erroNoPeriodo) {
    resumo.textContent = erroNoPeriodo;
    $('#tabela-metricas').replaceChildren();
    $('#tabela-throughput').replaceChildren();
    limparDestaques();
    return;
  }

  const r = metricasDoFluxo({ ...dadosDoFluxo, de, ate });
  // Destaques no topo da aba: os mesmos números do resumo, maiores.
  const throughput = r.throughputMedio.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  // Sem cartão concluído no período, a média é null: aparece só "—" (e não "— dias").
  const emDias = (media) => (media === null ? '—' : `${formatarDias(media)} dias`);
  $('#destaque-lead').textContent = emDias(r.leadTimeMedio);
  $('#destaque-cycle').textContent = emDias(r.cycleTimeMedio);
  $('#destaque-throughput').textContent = `${throughput} / semana`;
  resumo.textContent = `${r.cartoes.length} cartão(ões) concluído(s) no período · `
    + `Lead Time médio: ${formatarDias(r.leadTimeMedio)} dias · `
    + `Cycle Time médio: ${formatarDias(r.cycleTimeMedio)} dias · `
    // Throughput com até 2 casas: 1 cartão em 4 semanas aparece 0,25 (e não 0,3), como na conta à mão.
    + `Throughput médio: ${throughput} por semana`;

  // Valor de cada cartão, para conferir a conta (critério 3).
  $('#tabela-metricas').replaceChildren(
    linhaDeTabela('th', ['Cartão', 'Criado', 'Início', 'Concluído', 'Lead Time (dias)', 'Cycle Time (dias)']),
    ...r.cartoes.map((c) => linhaDeTabela('td', [
      c.titulo, formatarDataHora(c.criadoEm), c.inicioEm ? formatarDataHora(c.inicioEm) : '—',
      formatarDataHora(c.fimEm), formatarDias(c.leadTime), formatarDias(c.cycleTime),
    ])),
  );
  // Uma linha por semana (segunda a domingo), inclusive as semanas sem nenhum concluído.
  $('#tabela-throughput').replaceChildren(
    linhaDeTabela('th', ['Semana (segunda a domingo)', 'Concluídos']),
    ...r.throughput.map((s) => linhaDeTabela('td', [`a partir de ${diaCurto(s.semana)}`, String(s.concluidos)])),
  );
}

/** Volta os quatro destaques para "—" (ao trocar de board ou com período inválido). */
function limparDestaques() {
  for (const id of ['#destaque-previsao', '#destaque-lead', '#destaque-cycle', '#destaque-throughput']) {
    $(id).textContent = '—';
  }
  $('#destaque-previsao-nota').textContent = '';
}

/** "2026-11-16" → "16/11/2026". */
function diaCurto(dia) {
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
}

/** Uma linha de tabela com células th (cabeçalho) ou td. textContent: o título é texto do usuário. */
function linhaDeTabela(tipo, textos) {
  const linha = document.createElement('tr');
  linha.append(...textos.map((texto) => {
    const celula = document.createElement(tipo);
    if (tipo === 'th') celula.scope = 'col';
    celula.textContent = texto;
    return celula;
  }));
  return linha;
}

// ---------- Burndown da Sprint (história 6) ----------
// A conta está em burndown (regras.js), com a definição e o teste do exemplo feito à mão.
// Aqui: buscar as Sprints, criar uma nova, escolher qual mostrar e desenhar gráfico e tabela.
// Movimentos e cartões vêm de dadosDoFluxo (o que o quadro acabou de buscar): sem busca nova.

/** Busca as Sprints do board e os cartões de cada uma. escolher = id da Sprint para deixar selecionada. */
async function carregarSprints(escolher) {
  const [sprints, ligacoes] = await Promise.all([
    supabase.from('sprints').select('id, nome, inicio, fim')
      .eq('board_id', boardAtual.id).order('inicio', { ascending: false }), // a mais recente primeiro
    supabase.from('sprint_cartoes').select('sprint_id, cartao_id').eq('board_id', boardAtual.id),
  ]);
  if (sprints.error || ligacoes.error) {
    mostrarMensagem('Não foi possível carregar as Sprints.');
    return;
  }
  sprintsDoBoard = sprints.data;
  cartoesDasSprints = ligacoes.data;

  const lista = $('#sprint-escolhida');
  const antes = escolher ?? lista.value; // mantém a Sprint que estava escolhida
  lista.replaceChildren(...sprintsDoBoard.map((s) => {
    const opcao = document.createElement('option');
    opcao.value = s.id;
    opcao.textContent = `${s.nome} (${diaCurto(s.inicio)} a ${diaCurto(s.fim)})`; // nome é texto do usuário
    return opcao;
  }));
  if (sprintsDoBoard.some((s) => s.id === antes)) lista.value = antes;
  desenharBurndown();
}

$('#sprint-escolhida').addEventListener('change', desenharBurndown);

/** Caixinhas com os cartões do board, para escolher os da Sprint nova. Mantém o que já foi marcado. */
function preencherCartoesParaSprint() {
  const caixa = $('#cartoes-para-sprint');
  const marcados = new Set([...caixa.querySelectorAll('input:checked')].map((i) => i.value));
  caixa.replaceChildren(...cartoesAtuais.map((cartao) => {
    const rotulo = document.createElement('label');
    const caixinha = document.createElement('input');
    caixinha.type = 'checkbox';
    caixinha.value = cartao.id;
    caixinha.checked = marcados.has(cartao.id);
    const pontos = cartao.pontos === null ? 'sem pontos' : `${cartao.pontos} pt`;
    rotulo.append(caixinha, `${cartao.titulo} (${pontos})`); // texto puro, nunca vira HTML
    return rotulo;
  }));
}

$('#form-sprint').addEventListener('submit', (evento) => {
  evento.preventDefault();
  acao(criarSprint);
});

/** Cria a Sprint com os cartões marcados. A criar_sprint grava tudo numa transação só. */
async function criarSprint() {
  const nome = $('#nome-sprint').value;
  const inicio = $('#inicio-sprint').value;
  const fim = $('#fim-sprint').value;
  const cartoes = [...$('#cartoes-para-sprint').querySelectorAll('input:checked')].map((i) => i.value);
  const erros = validarSprint({ nome, inicio, fim, cartoes });
  if (erros.length > 0) {
    mostrarMensagem(erros.join(' '));
    return;
  }
  const { data: idNova, error } = await supabase.rpc('criar_sprint', {
    p_board: boardAtual.id, p_nome: nome.trim(), p_inicio: inicio, p_fim: fim, p_cartoes: cartoes,
  });
  if (error) {
    mostrarMensagem('Não foi possível criar a Sprint.');
    return;
  }
  $('#form-sprint').reset(); // limpa o nome, as datas e as caixinhas
  $('#detalhes-nova-sprint').open = false; // a Sprint foi criada: o gráfico toma o lugar do formulário
  await carregarSprints(idNova); // já mostra o burndown da Sprint nova
}

/** Número para a tela, com vírgula e até uma casa: 7.5 → "7,5"; 10 → "10". */
function numero(valor) {
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

/** Desenha o resumo, o aviso de cartões sem pontos, o gráfico e a tabela da Sprint escolhida. */
function desenharBurndown() {
  const resumo = $('#resumo-burndown');
  const aviso = $('#aviso-sem-pontos');
  const sprint = sprintsDoBoard.find((s) => s.id === $('#sprint-escolhida').value);
  // Sem Sprint não há tabela; com Sprint, ela volta (fechada, como antes).
  $('#detalhes-tabela-burndown').hidden = !sprint;
  if (!sprint) {
    resumo.textContent = 'Nenhuma Sprint criada ainda. Para ver o burndown, dê um nome, '
      + 'escolha as datas e marque os cartões da Sprint aqui embaixo.';
    aviso.textContent = '';
    $('#grafico-burndown').replaceChildren();
    $('#tabela-burndown').replaceChildren();
    // Primeiro passo: o formulário já aparece aberto, em vez de um painel vazio.
    $('#detalhes-nova-sprint').open = true;
    return;
  }

  const idsDaSprint = new Set(cartoesDasSprints.filter((l) => l.sprint_id === sprint.id).map((l) => l.cartao_id));
  const r = burndown({
    ...dadosDoFluxo,
    cartoes: dadosDoFluxo.cartoes.filter((c) => idsDaSprint.has(c.id)),
    inicio: sprint.inicio,
    fim: sprint.fim,
    hoje: diaEmSaoPaulo(new Date().toISOString()), // dias depois de hoje ainda não têm valor real
  });

  const ultimoDia = r.dias.filter((d) => d.real !== null).at(-1);
  resumo.textContent = `${idsDaSprint.size} cartão(ões) · ${r.total} pontos planejados · `
    + (ultimoDia ? `faltam ${ultimoDia.real} pontos em ${diaCurto(ultimoDia.dia)}`
      : 'a Sprint ainda não começou');
  // Critério 4: cartão sem pontos conta 0 no gráfico, por isso o time precisa ver e estimar.
  aviso.textContent = r.semPontos.length === 0 ? ''
    : `⚠ Cartões sem pontos (contam 0 no burndown; estimem): ${r.semPontos.map((c) => c.titulo).join(', ')}.`;

  $('#grafico-burndown').replaceChildren(graficoBurndown(r));
  // A tabela tem os mesmos números do gráfico, para conferir a conta (e para leitor de tela).
  $('#tabela-burndown').replaceChildren(
    linhaDeTabela('th', ['Dia', 'Ideal (pontos)', 'Real (pontos)']),
    ...r.dias.map((d) => linhaDeTabela('td', [diaCurto(d.dia), numero(d.ideal), d.real === null ? '—' : String(d.real)])),
  );
}

const SVG = 'http://www.w3.org/2000/svg';

/** Cria um elemento SVG com atributos e, se vier, um texto (textContent: nunca vira HTML). */
function elementoSvg(tipo, atributos, texto) {
  const elemento = document.createElementNS(SVG, tipo);
  for (const [nome, valor] of Object.entries(atributos)) elemento.setAttribute(nome, valor);
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

/**
 * Gráfico do burndown em SVG feito à mão (sem biblioteca): eixo de pontos (y) e dias (x),
 * linha ideal tracejada e linha real cheia com um ponto por dia. Passar o mouse num ponto
 * mostra o valor do dia (o <title> do SVG vira a dica do navegador).
 */
function graficoBurndown(r) {
  // Desenha na largura da caixa (de 320 a 640): no celular, o texto continua com 12 px de verdade,
  // em vez de um desenho de 640 encolhido (o texto ficava minúsculo).
  const largura = Math.max(320, Math.min(640, $('#grafico-burndown').clientWidth || 640));
  const altura = 280;
  const margem = { esquerda: 44, direita: 28, topo: 36, base: 32 };
  const areaX = largura - margem.esquerda - margem.direita;
  const areaY = altura - margem.topo - margem.base;
  const maximo = Math.max(r.total, 1); // evita dividir por zero se a Sprint tiver 0 pontos
  const n = r.dias.length;
  // Posição na tela: dia i no eixo x; v pontos no eixo y (0 embaixo, o total em cima).
  const x = (i) => margem.esquerda + (n === 1 ? areaX / 2 : (i * areaX) / (n - 1));
  const y = (v) => margem.topo + areaY - (v / maximo) * areaY;

  const svg = elementoSvg('svg', {
    viewBox: `0 0 ${largura} ${altura}`, class: 'grafico', role: 'img',
    'aria-label': `Burndown: ${r.total} pontos planejados. Os valores de cada dia estão na tabela abaixo.`,
  });

  // Grade e números do eixo y: zero, metade e o total.
  for (const v of [0, maximo / 2, maximo]) {
    svg.append(
      elementoSvg('line', { x1: margem.esquerda, x2: largura - margem.direita, y1: y(v), y2: y(v), class: 'grade' }),
      elementoSvg('text', { x: margem.esquerda - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'eixo' }, numero(v)),
    );
  }
  // Dias no eixo x (dd/mm). Sprint longa: um rótulo a cada "passo" dias, para não encavalar.
  const passo = Math.ceil(n / 8);
  r.dias.forEach((d, i) => {
    if (i % passo === 0 || i === n - 1) {
      svg.append(elementoSvg('text', { x: x(i), y: altura - 10, 'text-anchor': 'middle', class: 'eixo' },
        diaCurto(d.dia).slice(0, 5)));
    }
  });

  // Linhas: "x,y x,y ..." é o formato do polyline.
  const pontosDaLinha = (lista) => lista.map((p) => `${x(p.i)},${y(p.v)}`).join(' ');
  const ideal = r.dias.map((d, i) => ({ i, v: d.ideal }));
  const reais = r.dias.map((d, i) => ({ i, v: d.real, dia: d.dia })).filter((p) => p.v !== null);
  svg.append(elementoSvg('polyline', { points: pontosDaLinha(ideal), class: 'linha-ideal' }));
  svg.append(elementoSvg('polyline', { points: pontosDaLinha(reais), class: 'linha-real' }));
  for (const p of reais) {
    const grupo = elementoSvg('g', {});
    grupo.append(
      elementoSvg('title', {}, `${diaCurto(p.dia)}: faltam ${p.v} pontos (ideal: ${numero(r.dias[p.i].ideal)})`),
      elementoSvg('circle', { cx: x(p.i), cy: y(p.v), r: 10, class: 'alvo' }), // área do mouse
      elementoSvg('circle', { cx: x(p.i), cy: y(p.v), r: 4, class: 'ponto-real' }),
    );
    svg.append(grupo);
  }

  // Legenda em cima, à esquerda: amostra de cada linha + nome (a cor nunca fica sozinha).
  svg.append(
    elementoSvg('line', { x1: margem.esquerda, x2: margem.esquerda + 24, y1: 14, y2: 14, class: 'linha-real' }),
    elementoSvg('text', { x: margem.esquerda + 30, y: 18, class: 'legenda' }, 'Real'),
    elementoSvg('line', { x1: margem.esquerda + 80, x2: margem.esquerda + 104, y1: 14, y2: 14, class: 'linha-ideal' }),
    elementoSvg('text', { x: margem.esquerda + 110, y: 18, class: 'legenda' }, 'Ideal'),
  );
  return svg;
}

// ---------- Diagrama de fluxo cumulativo, CFD (história 7) ----------
// A conta está em cfd (regras.js), com a definição e o teste do exemplo feito à mão; o CSV, em cfdParaCsv.
// O período é o mesmo das métricas da história 5 (decisão do PO): mudar De/Até redesenha os dois.
// Movimentos e colunas vêm de dadosDoFluxo (o que o quadro acabou de buscar): sem busca nova.

// Paleta categórica conferida com o validador da skill dataviz (fundo branco): uma cor por coluna,
// na ordem do board. Da 9ª coluna em diante, cinza (decisão do PO); o nome fica na legenda e na tabela,
// por isso nenhuma coluna depende só da cor.
const CORES_CFD = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const CINZA_CFD = '#8c959f';
const corDaFaixa = (i) => CORES_CFD[i] ?? CINZA_CFD;

let cfdNaTela = null; // o último CFD desenhado: o "Baixar CSV" baixa exatamente o que está na tela

$('#metricas-de').addEventListener('change', desenharCfd);
$('#metricas-ate').addEventListener('change', desenharCfd);

/** Apaga o CFD (ao trocar de board ou com período inválido). */
function limparCfd(textoDoResumo = '') {
  cfdNaTela = null;
  $('#resumo-cfd').textContent = textoDoResumo;
  $('#legenda-cfd').replaceChildren();
  $('#grafico-cfd').replaceChildren();
  $('#tabela-cfd').replaceChildren();
  $('#baixar-cfd').disabled = true;
}

/** Desenha o resumo, a legenda, o gráfico e a tabela do CFD do período escolhido. */
function desenharCfd() {
  const de = $('#metricas-de').value;
  const ate = $('#metricas-ate').value;
  const erroNoPeriodo = validarPeriodo(de, ate); // a mesma conferência que a cfd faz
  if (erroNoPeriodo) {
    limparCfd(erroNoPeriodo);
    return;
  }
  if (dadosDoFluxo.colunas.length === 0) { // o board ainda está carregando
    limparCfd();
    return;
  }

  const r = cfd({
    movimentos: dadosDoFluxo.movimentos, colunas: dadosDoFluxo.colunas, de, ate,
    hoje: diaEmSaoPaulo(new Date().toISOString()), // dias depois de hoje ficam de fora (revisão do PR #22)
  });
  if (r.dias.length === 0) {
    limparCfd('O período escolhido ainda não começou: escolha um "De" até hoje.');
    return;
  }
  cfdNaTela = { r, de, ate };

  const ultimo = r.dias.at(-1);
  const noBoard = ultimo.quantidades.reduce((soma, q) => soma + q, 0);
  $('#resumo-cfd').textContent = `${r.dias.length} dia(s) · no fim de ${diaCurto(ultimo.dia)}, `
    + `${noBoard} cartão(ões) no board`;

  // Legenda: amostra da cor + nome da coluna (textContent: o nome é texto do usuário).
  $('#legenda-cfd').replaceChildren(...r.colunas.map((c, i) => {
    const item = document.createElement('li');
    const amostra = document.createElement('span');
    amostra.className = 'amostra';
    amostra.style.background = corDaFaixa(i);
    const nome = document.createElement('span');
    nome.textContent = c.nome;
    item.append(amostra, nome);
    return item;
  }));

  $('#grafico-cfd').replaceChildren(graficoCfd(r));
  // A tabela tem os mesmos números do gráfico (critério 1), para conferir e para leitor de tela.
  $('#tabela-cfd').replaceChildren(
    linhaDeTabela('th', ['Dia', ...r.colunas.map((c) => c.nome)]),
    ...r.dias.map((d) => linhaDeTabela('td', [diaCurto(d.dia), ...d.quantidades.map(String)])),
  );
  $('#baixar-cfd').disabled = false;
}

// Critério 4: baixar os dados do gráfico em CSV, gerado no navegador (sem servidor).
$('#baixar-cfd').addEventListener('click', () => {
  if (!cfdNaTela) return;
  // O "\uFEFF" no começo (BOM) avisa ao Excel que o texto é UTF-8; sem ele, "Concluído" vira "ConcluÃ­do".
  const arquivo = new Blob(['\uFEFF', cfdParaCsv(cfdNaTela.r)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(arquivo);
  // Só datas (o nome do board fica de fora): o primeiro e o último dia que estão no arquivo,
  // porque o "Até" escolhido pode estar no futuro e os dias depois de hoje são cortados.
  const { dias } = cfdNaTela.r;
  link.download = `cfd-${dias[0].dia}-a-${dias.at(-1).dia}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000); // libera a memória depois que o download começou
});

/**
 * Gráfico do CFD em SVG feito à mão (sem biblioteca): áreas empilhadas, uma por coluna. A última
 * coluna do board fica embaixo e a primeira em cima, como no CFD da Sprint 1 (scripts/metricas.mjs).
 * Passar o mouse num dia mostra quantos cartões havia em cada coluna (o <title> vira a dica).
 */
function graficoCfd(r) {
  // Mesma ideia do burndown: desenha na largura da caixa, para o texto não encolher no celular.
  const largura = Math.max(320, Math.min(640, $('#grafico-cfd').clientWidth || 640));
  const altura = 280;
  const margem = { esquerda: 44, direita: 28, topo: 16, base: 32 }; // 28: o último dd/mm não sai cortado
  const areaX = largura - margem.esquerda - margem.direita;
  const areaY = altura - margem.topo - margem.base;
  const n = r.dias.length;
  const totalDoDia = (d) => d.quantidades.reduce((soma, q) => soma + q, 0);
  const maximo = Math.max(1, ...r.dias.map(totalDoDia)); // board vazio: evita dividir por zero
  // Posição na tela: dia i no eixo x; v cartões no eixo y (0 embaixo, o máximo em cima).
  const x = (i) => margem.esquerda + (n === 1 ? areaX / 2 : (i * areaX) / (n - 1));
  const y = (v) => margem.topo + areaY - (v / maximo) * areaY;

  const svg = elementoSvg('svg', {
    viewBox: `0 0 ${largura} ${altura}`, class: 'grafico', role: 'img',
    'aria-label': `CFD de ${diaCurto(r.dias[0].dia)} a ${diaCurto(r.dias.at(-1).dia)}. `
      + 'Os números de cada dia estão na tabela abaixo.',
  });

  // Grade e números do eixo y (cartões são inteiros): zero, metade e o máximo, sem repetir.
  for (const v of new Set([0, Math.round(maximo / 2), maximo])) {
    svg.append(
      elementoSvg('line', { x1: margem.esquerda, x2: largura - margem.direita, y1: y(v), y2: y(v), class: 'grade' }),
      elementoSvg('text', { x: margem.esquerda - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'eixo' }, String(v)),
    );
  }
  // Dias no eixo x (dd/mm). Período longo: um rótulo a cada "passo" dias, para não encavalar.
  // O último dia sempre tem rótulo; por isso, o rótulo regular colado nele fica de fora
  // (de 02/11 a 24/11, o 23/11 encavalava com o 24/11).
  const passo = Math.ceil(n / 8);
  r.dias.forEach((d, i) => {
    if (i === n - 1 || (i % passo === 0 && n - 1 - i >= passo)) {
      svg.append(elementoSvg('text', { x: x(i), y: altura - 10, 'text-anchor': 'middle', class: 'eixo' },
        diaCurto(d.dia).slice(0, 5)));
    }
  });

  // Período de um dia só: a área vira uma faixa da largura toda (com um ponto só, não teria largura).
  const xs = n === 1 ? [margem.esquerda, largura - margem.direita] : r.dias.map((_, i) => x(i));
  const valoresNosXs = (valores) => (n === 1 ? [valores[0], valores[0]] : valores);

  // Empilha de baixo para cima: começa pela última coluna. "base" é onde a faixa de cada dia começa.
  let base = r.dias.map(() => 0);
  for (let c = r.colunas.length - 1; c >= 0; c -= 1) {
    const topo = r.dias.map((d, i) => base[i] + d.quantidades[c]);
    if (r.dias.some((d) => d.quantidades[c] > 0)) { // coluna vazia o período todo não tem área
      const ida = xs.map((px, i) => `${px},${y(valoresNosXs(topo)[i])}`);           // topo, da esquerda para a direita
      const volta = xs.map((px, i) => `${px},${y(valoresNosXs(base)[i])}`).reverse(); // base, de volta
      // Contorno de 2 px na cor do fundo do gráfico (classe faixa-cfd, no CSS): separa uma faixa da
      // outra, no tema claro e no escuro.
      svg.append(elementoSvg('polygon', {
        points: [...ida, ...volta].join(' '), fill: corDaFaixa(c), class: 'faixa-cfd',
      }));
    }
    base = topo;
  }

  // Uma faixa invisível por dia, por cima de tudo: o hover mostra os números daquele dia.
  const larguraDoDia = n === 1 ? areaX : areaX / (n - 1);
  r.dias.forEach((d, i) => {
    const inicio = Math.max(margem.esquerda, (n === 1 ? margem.esquerda : x(i) - larguraDoDia / 2));
    const fim = Math.min(largura - margem.direita, (n === 1 ? largura - margem.direita : x(i) + larguraDoDia / 2));
    const faixa = elementoSvg('rect', { x: inicio, y: margem.topo, width: fim - inicio, height: areaY, class: 'dia-cfd' });
    faixa.append(elementoSvg('title', {}, `${diaCurto(d.dia)}: `
      + r.colunas.map((c, k) => `${c.nome} ${d.quantidades[k]}`).join(' · ')));
    svg.append(faixa);
  });
  return svg;
}

// ---------- Previsão de entrega (história 8) ----------
// As contas estão em throughputDiario e preverEntrega (regras.js), com a definição e os testes.
// Aqui só escolhemos a semente, lemos o período e desenhamos o resumo e a tabela.
// Dados de dadosDoFluxo (o que o quadro acabou de buscar): sem busca nova, e nada é gravado no banco.

/** Semente nova para a tela. O Math.random fica aqui, fora da regra: a simulação recebe a semente por parâmetro e fica testável. */
function sortearSemente() {
  $('#semente-previsao').value = String(Math.floor(Math.random() * 1000000));
}
sortearSemente(); // ao abrir a página
$('#nova-semente').addEventListener('click', () => {
  sortearSemente();
  desenharPrevisao();
  desenharESe(); // o "E se…?" usa a mesma semente (história 9)
});
for (const campo of ['#semente-previsao', '#metricas-de', '#metricas-ate']) {
  $(campo).addEventListener('change', desenharPrevisao);
  $(campo).addEventListener('change', desenharESe);
}

/** Apaga a previsão (ao trocar de board, com período inválido ou sem dados para prever). */
function limparPrevisao(textoDoResumo = '', aviso = '') {
  $('#resumo-previsao').textContent = textoDoResumo;
  $('#aviso-previsao').textContent = aviso;
  $('#tabela-previsao').replaceChildren();
  $('#barras-previsao').replaceChildren();
  $('#destaque-previsao').textContent = '—';
  $('#destaque-previsao-nota').textContent = textoDoResumo === '' ? '' : 'sem previsão: veja o painel abaixo';
}

/** Roda a simulação com a semente da tela e mostra as datas de 50%, 85% e 95%. */
function desenharPrevisao() {
  const de = $('#metricas-de').value;
  const ate = $('#metricas-ate').value;
  const erroNoPeriodo = validarPeriodo(de, ate); // a mesma conferência que a throughputDiario faz
  if (erroNoPeriodo) {
    limparPrevisao(erroNoPeriodo);
    return;
  }
  if (dadosDoFluxo.colunas.length === 0) { // o board ainda está carregando
    limparPrevisao();
    return;
  }
  const semente = lerSemente(); // a mesma leitura vale para o "E se…?" (história 9)
  if (semente === null) {
    limparPrevisao('A semente precisa ser um número inteiro, 0 ou maior.');
    return;
  }

  const hoje = diaEmSaoPaulo(new Date().toISOString());
  const historico = throughputDiario({ ...dadosDoFluxo, de, ate, hoje });
  const restantes = contarRestantes(dadosDoFluxo);
  const r = preverEntrega({
    throughputDiario: historico.map((d) => d.concluidos), restantes, hoje, sortear: criarSorteio(semente),
  });

  const periodo = historico.length === 0 ? 'sem dias de histórico'
    : `histórico de ${historico.length} dia(s), de ${diaCurto(historico[0].dia)} a ${diaCurto(historico.at(-1).dia)}`;
  if (r.erro) {
    limparPrevisao(`${restantes} cartão(ões) restante(s) · ${periodo}. ${r.erro}`, r.aviso ?? '');
    return;
  }
  const concluidosNoHistorico = historico.reduce((soma, d) => soma + d.concluidos, 0);
  $('#resumo-previsao').textContent = `${restantes} cartão(ões) restante(s) · ${periodo}, `
    + `com ${concluidosNoHistorico} concluído(s) · ${SIMULACOES_PADRAO.toLocaleString('pt-BR')} cenários`;
  // dias null = essa chance passou do teto de dias (TETO_DE_DIAS, em regras.js).
  const passouDoTeto = r.previsoes.some((p) => p.dias === null);
  const avisos = [r.aviso, passouDoTeto ? 'O ritmo atual é baixo demais para prever com segurança.' : null];
  $('#aviso-previsao').textContent = avisos.filter(Boolean).join(' '); // critério 3 e o teto
  $('#tabela-previsao').replaceChildren(
    linhaDeTabela('th', ['Chance de terminar', 'Até o dia', 'Dias a partir de hoje']),
    ...r.previsoes.map((p) => linhaDeTabela('td', p.dias === null
      ? [`${p.chance}%`, 'mais de 10 anos', `mais de ${TETO_DE_DIAS.toLocaleString('pt-BR')}`]
      : [`${p.chance}%`, diaCurto(p.dia), String(p.dias)])),
  );

  // Barras: o comprimento é proporcional aos dias; a maior chance (a mais longa) ocupa o trilho todo.
  // Chance que passou do teto (dias null) também ocupa o trilho todo.
  const maisLonga = Math.max(...r.previsoes.map((p) => p.dias ?? 0), 1);
  $('#barras-previsao').replaceChildren(...r.previsoes.map((p) => {
    const item = document.createElement('li');
    const chance = document.createElement('strong');
    chance.textContent = `${p.chance}%`;
    const trilho = document.createElement('span');
    trilho.className = 'trilho';
    trilho.setAttribute('aria-hidden', 'true'); // a data ao lado já diz tudo; a barra é só visual
    const barra = document.createElement('span');
    barra.style.width = p.dias === null ? '100%' : `${Math.max(4, (p.dias / maisLonga) * 100)}%`;
    trilho.append(barra);
    const data = document.createElement('span');
    data.className = 'data';
    data.textContent = p.dias === null ? 'mais de 10 anos' : diaCurto(p.dia);
    item.append(chance, trilho, data);
    return item;
  }));

  // Destaque no topo da aba: a data de 85% (a que o time usa para combinar prazo).
  const de85 = r.previsoes.find((p) => p.chance === 85);
  $('#destaque-previsao').textContent = !de85 ? '—'
    : de85.dias === null ? 'mais de 10 anos' : `até ${diaCurto(de85.dia)}`; // com o ano: pode virar o ano
  $('#destaque-previsao-nota').textContent = `85% de chance para os ${restantes} cartão(ões) que faltam`;
}

/** A semente da tela, ou null se o campo não tem um inteiro de 0 para cima. */
function lerSemente() {
  const texto = $('#semente-previsao').value.trim();
  const semente = Number(texto);
  return texto !== '' && Number.isInteger(semente) && semente >= 0 ? semente : null;
}

// ---------- Simulador "E se…?" (história 9) ----------
// As contas estão em cartoesRestantes, restantesDoCenario, preverEntrega e chanceAteData (regras.js).
// Aqui só lemos o formulário e desenhamos o cenário atual e o simulado lado a lado.
// Nada é gravado no banco (critérios 1 e 4): "tirar" e "acrescentar" mudam só o número de
// restantes que entra na simulação. O board e o histórico de movimentos continuam iguais.

// Ids dos cartões marcados para tirar. Fica numa variável porque a lista de caixas é desenhada de novo
// a cada movimento do board, e as marcas não podem se perder.
let tiradosESe = new Set();

/** Data-alvo inicial: hoje + 14 dias (decisão provisória, para o PO confirmar). */
function alvoPadrao() {
  const hoje = diaEmSaoPaulo(new Date().toISOString());
  return new Date(Date.parse(`${hoje}T00:00:00Z`) + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
$('#alvo-e-se').value = alvoPadrao();
// Caixas de marcar, "acrescentar" e data-alvo: qualquer mudança no formulário refaz a simulação.
$('#form-e-se').addEventListener('change', desenharESe);
$('#form-e-se').addEventListener('submit', (evento) => evento.preventDefault()); // Enter não recarrega

/** Apaga o resultado do "E se…?" (ao trocar de board ou quando não dá para simular). */
function limparESe(aviso = '') {
  $('#aviso-e-se').textContent = aviso;
  $('#tabela-e-se').replaceChildren();
}

/** Uma caixa de marcar para cada cartão restante, mantendo as marcas de antes. */
function desenharCartoesESe(restantes) {
  // Cartão que foi concluído (ou saiu do board) desde a última vez não pode continuar marcado.
  const idsRestantes = new Set(restantes.map((c) => c.id));
  tiradosESe = new Set([...tiradosESe].filter((id) => idsRestantes.has(id)));
  if (restantes.length === 0) {
    const nenhum = document.createElement('p');
    nenhum.className = 'resumo-apagado';
    nenhum.textContent = 'Nenhum cartão restante: tudo está em Concluído.';
    $('#cartoes-e-se').replaceChildren(nenhum);
    return;
  }
  $('#cartoes-e-se').replaceChildren(...restantes.map((cartao) => {
    const rotulo = document.createElement('label');
    const caixa = document.createElement('input');
    caixa.type = 'checkbox';
    caixa.checked = tiradosESe.has(cartao.id);
    // Este evento roda antes do "change" do formulário (que refaz a conta), então a conta já vê a marca.
    caixa.addEventListener('change', () => {
      if (caixa.checked) tiradosESe.add(cartao.id);
      else tiradosESe.delete(cartao.id);
    });
    const titulo = document.createElement('span');
    titulo.textContent = cartao.titulo; // texto do usuário: só por textContent
    rotulo.append(caixa, titulo);
    return rotulo;
  }));
}

/** Roda a previsão do cenário atual e do simulado, com a mesma semente, e mostra lado a lado. */
function desenharESe() {
  if (dadosDoFluxo.colunas.length === 0) { // o board ainda está carregando
    limparESe();
    return;
  }
  // A lista de caixas NÃO é redesenhada aqui: se fosse, a caixa que acabou de ser marcada sairia da
  // página e o foco do teclado se perderia. Ela é desenhada quando os dados do board mudam.
  const restantes = cartoesRestantes(dadosDoFluxo);

  const de = $('#metricas-de').value;
  const ate = $('#metricas-ate').value;
  const erroNoPeriodo = validarPeriodo(de, ate);
  if (erroNoPeriodo) {
    limparESe(erroNoPeriodo);
    return;
  }
  const semente = lerSemente();
  if (semente === null) {
    limparESe('A semente precisa ser um número inteiro, 0 ou maior.');
    return;
  }
  const textoAcrescentar = $('#acrescentar-e-se').value.trim();
  const cenario = restantesDoCenario({
    restantes: restantes.length,
    tirados: tiradosESe.size,
    acrescentados: textoAcrescentar === '' ? Number.NaN : Number(textoAcrescentar),
  });
  if (cenario.erro) {
    limparESe(cenario.erro);
    return;
  }

  const hoje = diaEmSaoPaulo(new Date().toISOString());
  const historico = throughputDiario({ ...dadosDoFluxo, de, ate, hoje }).map((d) => d.concluidos);
  if (!historico.some((n) => n > 0)) {
    limparESe('Nenhum cartão concluído no histórico: ainda não dá para simular.');
    return;
  }
  // A MESMA semente nos dois cenários: a diferença entre as colunas vem só do escopo, não da sorte.
  const prever = (quantos) => preverEntrega({
    throughputDiario: historico, restantes: quantos, hoje, sortear: criarSorteio(semente),
  });
  const dataAlvo = $('#alvo-e-se').value;
  const colunas = [restantes.length, cenario.restantes].map((quantos) => {
    // Sem cartões restantes não há o que simular: já está tudo pronto.
    if (quantos === 0) return { quantos, r: null, chance: { erro: null, chance: 100 } };
    const r = prever(quantos);
    return { quantos, r, chance: chanceAteData({ duracoes: r.duracoes, hoje, dataAlvo }) };
  });

  const erroDaData = colunas[0].chance.erro ?? colunas[1].chance.erro; // a data-alvo é a mesma nas duas
  const avisos = [colunas.find((c) => c.r)?.r.aviso, erroDaData];
  $('#aviso-e-se').textContent = avisos.filter(Boolean).join(' ');

  const textoDaData = (r, chance) => {
    if (r === null) return 'já concluído';
    const p = r.previsoes.find((x) => x.chance === chance);
    return p.dias === null ? 'mais de 10 anos' : diaCurto(p.dia);
  };
  // Arredonda para baixo: 99,6% aparece como 99%, para nunca prometer 100% sem ser 100%.
  const textoDaChance = (c) => (c.chance.erro ? '—' : `${Math.floor(c.chance.chance)}%`);
  const rotuloDaChance = dataAlvo && !erroDaData ? `Chance de terminar até ${diaCurto(dataAlvo)}` : 'Chance até a data-alvo';
  $('#tabela-e-se').replaceChildren(
    linhaDeTabela('th', ['', 'Atual', 'E se…?']),
    linhaDeTabela('td', ['Cartões restantes', ...colunas.map((c) => String(c.quantos))]),
    linhaDeTabela('td', [rotuloDaChance, ...colunas.map(textoDaChance)]),
    ...[50, 85, 95].map((chance) => linhaDeTabela('td',
      [`${chance}% de chance até`, ...colunas.map((c) => textoDaData(c.r, chance))])),
  );
}

// ---------- Início ----------
// A sessão do Supabase fica guardada no navegador: quem já entrou vai direto para os boards.
atualizarModo();
const { data: { session }, error } = await supabase.auth.getSession();
if (error) {
  mostrarTela('tela-entrar');
  mostrarMensagem('Não foi possível conectar ao Supabase.');
} else if (session) {
  acao(abrirMeusBoards);
} else {
  mostrarTela('tela-entrar');
}
