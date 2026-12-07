import { StageContent } from '../types';

export const MATH_TRACK: StageContent[] = [
  {
    id: 'math-1',
    discipline: 'matematica',
    stageNumber: 1,
    title: 'Operações Básicas, Números e Frações',
    subtitle: 'Conjuntos numéricos práticos, regras de sinais, hierarquia de operações, frações, decimais e arredondamento',
    whyNow: 'Sem segurança em sinais, parênteses e frações, cálculos simples de densidade, concentração e circuitos travam antes mesmo da Química ou Física começarem.',
    pdfPages: 'Nivelamento PetroLab · Pré-requisito de Química e Física',
    pdfComparisonNote:
      'Módulo M1 de Matemática de Nivelamento (preparação para cálculos de Química e Física e base inicial para Matemática dos editais Petrobras Operação e Transpetro Dutos e Terminais).',
    subtopics: [
      {
        id: 'm1-conjuntos-operacoes',
        title: 'Números naturais, inteiros, racionais e reais + 4 operações',
        objective: 'Reconhecer os tipos de números usados em medidas e executar as quatro operações fundamentais com segurança.',
        prerequisite: 'Nenhum — ponto de partida da plataforma.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm1-sinais-hierarquia',
        title: 'Regras de sinais, hierarquia das operações e parênteses',
        objective: 'Aplicar corretamente sinais positivos/negativos e a ordem de resolução de expressões numéricas.',
        prerequisite: 'As quatro operações básicas com inteiros.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
        secondExplanation: {
          triggerHint: 'Dificuldade com sinal negativo em multiplicação vs adição?',
          explanation:
            'Na adição/subtração, pense em saldo financeiro: -5 + 2 significa dever 5 e pagar 2 (ainda deve 3 → -3). Já na multiplicação/divisão, o sinal de menos funciona como "inverter": (-3) × (-2) inverte duas vezes, voltando para +6.',
          example: '(-4) + (-6) = -10 (soma dívidas) | (-4) × (-6) = +24 (sinais iguais na multiplicação dão positivo).',
        },
      },
      {
        id: 'm1-fracoes-equivalencia',
        title: 'Frações: significado, simplificação, equivalência e comparação',
        objective: 'Interpretar frações como partes de um todo ou razão, simplificar até a forma irredutível e comparar valores.',
        prerequisite: 'Divisão exata e múltiplos de um número.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm1-fracoes-operacoes',
        title: 'Operações com frações: soma, subtração, multiplicação e divisão',
        objective: 'Somar e subtrair frações igualando os denominadores (por equivalência/MMC) e multiplicar ou dividir frações corretamente.',
        prerequisite: 'Equivalência e simplificação de frações.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
        secondExplanation: {
          triggerHint: 'Por que NÃO podemos somar os denominadores diretamente?',
          explanation:
            'O denominador diz o tamanho de cada fatia, não a quantidade! Somar 1/2 + 1/4 não pode dar 2/6 (que é menor que 1/2!). Primeiro dividimos o inteiro no mesmo tamanho de fatia: 1/2 = 2/4. Agora sim, 2 fatias de 1/4 + 1 fatia de 1/4 = 3/4.',
          example: '1/3 + 1/6 → troque 1/3 por 2/6 (multiplica cima e baixo por 2) → 2/6 + 1/6 = 3/6 = 1/2.',
        },
      },
      {
        id: 'm1-decimais-arredondamento',
        title: 'Números decimais, conversão fração ↔ decimal e arredondamento',
        objective: 'Converter frações em decimais (e vice-versa) e arredondar leituras numéricas sem perder precisão operacional.',
        prerequisite: 'Divisão e leitura de casas decimais (décimos, centésimos, milésimos).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
    ],
    step1DiagnosticIntro:
      'Antes de estudar os detalhes de M1, faça uma checagem rápida sobre sinais, hierarquia, frações e decimais. Errar aqui apenas indica o que você deve priorizar.',
    step2SimpleExplanation: [
      'No dia a dia técnico usamos quatro famílias práticas de números: Naturais (0, 1, 2... para contar itens), Inteiros (..., -2, -1, 0, 1, 2... para temperaturas negativas ou variação de pressão/saldo), Racionais (números que podem virar fração ou decimal finito/dízima, como 3/4 = 0,75) e Reais (todos os anteriores mais raízes inexatas e π ≈ 3,14).',
      'Expressões numéricas têm fila de prioridade obrigatória: (1) resolva o que está dentro de Parênteses ( ), Colchetes [ ] e Chaves { }; (2) resolva Potências e Raízes; (3) resolva Multiplicações e Divisões da esquerda para a direita; (4) por último, Adições e Subtrações.',
      'Uma fração a/b representa "a" partes de um todo dividido em "b" partes iguais (e também significa a ÷ b). Simplificar é dividir numerador e denominador pelo mesmo número sem mudar o valor (ex.: 6/8 = 3/4).',
      'Para somar ou subtrair frações de denominadores diferentes, primeiro as transformamos em frações equivalentes de mesmo denominador (usando o MMC ou múltiplos comuns). Na multiplicação, multiplica-se numerador com numerador e denominador com denominador. Na divisão de frações, mantém-se a primeira e multiplica-se pelo inverso da segunda.',
      'Para converter fração em decimal, basta dividir o numerador pelo denominador (3/4 = 3 ÷ 4 = 0,75). Para arredondar, observe o dígito seguinte à casa desejada: se for 0 a 4, mantém; se for 5 a 9, sobe 1 unidade.',
    ],
    step3TechnicalConcept: [
      'Regras de sinais: Adição/Subtração → sinais iguais somam módulos e mantêm o sinal; sinais diferentes subtraem módulos e mantêm o sinal do maior módulo. Multiplicação/Divisão → sinais iguais resultam em (+); sinais diferentes resultam em (-).',
      'Hierarquia estrita (PEMDAS adaptado): Parênteses → Potenciação/Radiciação → Multiplicação/Divisão (ordem da esquerda para direita) → Adição/Subtração.',
      'Equivalência de frações: a/b = (a·k)/(b·k) para k ≠ 0. Soma com mesmo denominador: a/c + b/c = (a + b)/c. Divisão: (a/b) ÷ (c/d) = (a/b) · (d/c).',
      'Conversão decimal → fração: 0,25 = 25/100 = 1/4; 0,125 = 125/1000 = 1/8. Em cálculos com vários passos, só arredonde no resultado final para evitar erro acumulado.',
    ],
    step4WorkedExamples: [
      {
        title: 'Hierarquia com parênteses e sinais em expressão de balanço térmico',
        problem: 'Calcule o valor de E = 20 - 3 × (4 - 9) + (-12) ÷ 4.',
        steps: [
          'Linha 1 [Parênteses]: Resolver (4 - 9) = -5 → E = 20 - 3 × (-5) + (-12) ÷ 4.',
          'Linha 2 [Multiplicação e Divisão]: -3 × (-5) = +15 e (-12) ÷ 4 = -3 → E = 20 + 15 - 3.',
          'Linha 3 [Adição e Subtração]: 20 + 15 = 35; depois 35 - 3 = 32.',
        ],
        finalAnswer: 'E = 32.',
      },
      {
        title: 'Soma e subtração de frações de capacidades de tanque (com MMC)',
        problem:
          'Um tanque estava com 1/3 de sua capacidade e recebeu mais 1/4 da capacidade total de óleo. Depois, transferiu-se 1/6 da capacidade total. Qual fração do tanque permanece ocupada?',
        steps: [
          'Linha 1 [Montagem]: Fração final = 1/3 + 1/4 - 1/6.',
          'Linha 2 [Denominador comum — MMC(3, 4, 6) = 12]: Converter cada fração: 1/3 = 4/12; 1/4 = 3/12; 1/6 = 2/12.',
          'Linha 3 [Operar somente os numeradores]: (4 + 3 - 2) / 12 = 5/12.',
          'Linha 4 [Conferir simplificação]: 5 e 12 não têm divisor comum > 1 (fração irredutível).',
        ],
        finalAnswer: '5/12 da capacidade do tanque permanece ocupada (≈ 0,417 ou 41,7%).',
      },
      {
        title: 'Divisão de frações e conversão para decimal',
        problem: 'Calcule (3/4) ÷ (3/8) e converta 5/8 para número decimal.',
        steps: [
          'Linha 1 [Inverter a segunda fração]: (3/4) ÷ (3/8) = (3/4) × (8/3).',
          'Linha 2 [Multiplicar e simplificar]: (3 × 8) / (4 × 3) = 24 / 12 = 2.',
          'Linha 3 [Fração → decimal]: 5 ÷ 8 = 0,625.',
        ],
        finalAnswer: 'Divisão = 2 · Decimal de 5/8 = 0,625.',
      },
    ],
    step5IndustryApplication: {
      dailyLife:
        'Dividir uma conta em partes iguais, calcular descontos com frações (1/4 de economia = 0,25) e somar leituras de temperatura negativa com positiva.',
      petrobrasTranspetro:
        'Leituras de variação de temperatura (ex.: de -15 °C para +25 °C exige regra de sinais: 25 - (-15) = +40 °C), cálculo de resistência equivalente em paralelo (1/R_eq = 1/R₁ + 1/R₂ usa diretamente soma de frações com MMC!) e frações de volume em bateladas de tanques.',
    },
    step6FormulasAndUnits: [
      {
        expression: 'a/b + c/d = (a·d + c·b) / (b·d)  |  (a/b) ÷ (c/d) = (a/b) · (d/c)',
        description: 'Soma de frações via denominador comum e divisão pelo inverso.',
        variables: [
          { symbol: 'a, c', meaning: 'Numeradores (quantas partes tomadas)', unit: 'número real' },
          { symbol: 'b, d', meaning: 'Denominadores (partes em que o todo foi dividido, ≠ 0)', unit: 'número real ≠ 0' },
        ],
      },
    ],
    step7VisualModel: {
      type: 'svg-diagram',
      preset: 'math-fractions-equivalence',
      caption: 'Visualização de frações equivalentes (1/2 = 2/4 = 3/6) e por que denominadores precisam ser igualados antes de somar.',
    },
    step8ExamTraps: [
      'Somar numeradores E denominadores (ex.: 1/2 + 1/3 = 2/5) é o erro nº 1 em frações — denominadores indicam o tamanho das partes e nunca devem ser somados!',
      'Resolver adição antes de multiplicação (ex.: fazer 2 + 3 × 4 = 5 × 4 = 20 em vez de 2 + 12 = 14). Multiplicação e divisão sempre vêm antes.',
      'Confundir (-3)² = +9 com -3² = -9: sem parênteses, o expoente só afeta o 3 e o sinal negativo permanece fora.',
    ],
    step9PracticePrompt:
      'Resolva os exercícios progressivos de M1 sobre sinais, parênteses, frações e decimais. Cada erro traz a explicação do passo exato onde houve desvio.',
    step10SelfExplanationPrompt:
      'Explique com suas palavras: por que precisamos encontrar um denominador comum antes de somar duas frações diferentes, e qual é a ordem correta das operações?',
    reviewChecklist: [
      'Sinais iguais na multiplicação/divisão dão (+); diferentes dão (-).',
      'Ordem: Parênteses → Potências/Raízes → × e ÷ → + e -.',
      'Soma/subtração de frações exige mesmo denominador (MMC); nunca some denominadores.',
      'Dividir frações = manter a primeira e multiplicar pelo inverso da segunda.',
      'Fração → decimal: divida o numerador pelo denominador; arredonde apenas ao final.',
    ],
  },
  {
    id: 'math-2',
    discipline: 'matematica',
    stageNumber: 2,
    title: 'Potenciação, Radiciação e Notação Científica',
    subtitle: 'Propriedades de potências, expoente zero e negativo, raízes simples, notação científica e ordem de grandeza',
    whyNow: 'Essencial para lidar com cargas elétricas (10⁻¹⁹ C), Avogadro (10²³), velocidades da luz (3×10⁸ m/s), prefixos SI e fórmula de energia cinética (v²).',
    pdfPages: 'Nivelamento PetroLab · Pré-requisito de Física E1/E4/E8/E9 e Química E2/E6',
    pdfComparisonNote:
      'Módulo M2 focado nas regras operacionais de potências, raízes e potências de 10 necessárias às fórmulas físicas e químicas, sem algebrismo excessivo.',
    subtopics: [
      {
        id: 'm2-potenciacao',
        title: 'Potenciação: base, expoente, expoente zero e expoente negativo',
        objective: 'Compreender o significado de aⁿ, inclusive a⁰ = 1 e a⁻ⁿ = 1/aⁿ em nível introdutório.',
        prerequisite: 'Multiplicação e frações (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
        secondExplanation: {
          triggerHint: 'Por que expoente negativo NÃO torna o número negativo?',
          explanation:
            'O sinal negativo no expoente não muda o sinal da base; ele indica INVERSÃO (passar para o denominador). Por exemplo, 10⁻² significa 1 / 10² = 1 / 100 = 0,01 (um número positivo muito pequeno!).',
          example: '2⁻³ = 1 / 2³ = 1/8 = 0,125 (positivo!) · 10⁻³ = 1/1000 = 0,001.',
        },
      },
      {
        id: 'm2-operacoes-potencias',
        title: 'Multiplicação, divisão de mesma base e potência de potência',
        objective: 'Operar rapidamente potências de mesma base sem expandir todos os zeros.',
        prerequisite: 'Definição de potência e regras de sinais (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm2-radiciacao',
        title: 'Raiz quadrada, raízes simples e relação com potenciação',
        objective: 'Calcular raízes quadradas e cúbicas básicas e relacionar raiz à potência fracionária.',
        prerequisite: 'Potências quadradas e cúbicas de números inteiros.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm2-notacao-ordem',
        title: 'Notação científica (a × 10ⁿ) e ordem de grandeza',
        objective: 'Escrever números muito grandes ou muito pequenos em notação científica e estimar sua ordem de grandeza.',
        prerequisite: 'Potências de base 10 e deslocamento de vírgula.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
    ],
    step1DiagnosticIntro:
      'Checagem rápida de M2: avalie se você domina expoentes negativos, multiplicação/divisão de potências de mesma base, raízes simples e notação científica.',
    step2SimpleExplanation: [
      'Potenciação é uma multiplicação repetida da mesma base: aⁿ significa multiplicar "a" por ele mesmo "n" vezes (ex.: 2⁴ = 2×2×2×2 = 16). Por definição matemática consistente com as divisões, todo número não nulo elevado a zero vale 1 (a⁰ = 1).',
      'Expoente negativo indica inverso: a⁻ⁿ = 1 / aⁿ. Nas potências de 10 isso é mágico: 10³ = 1.000 (3 zeros à direita); 10⁻³ = 0,001 (3 casas decimais).',
      'Para potências de MESMA base: na multiplicação, mantém a base e SOMA os expoentes; na divisão, mantém a base e SUBTRAI os expoentes; na potência de potência, MULTIPLICA os expoentes.',
      'Radiciação é a operação inversa da potenciação: √25 = 5 porque 5² = 25; ∛8 = 2 porque 2³ = 8. Também podemos escrever √a = a^(1/2).',
      'Notação científica padroniza qualquer medida no formato N = a × 10ⁿ, onde 1 ≤ a < 10 e n é inteiro. Se a vírgula anda para a ESQUERDA (diminuindo o coeficiente), o expoente n AUMENTA. Se a vírgula anda para a DIREITA (aumentando o coeficiente), o expoente n DIMINUI.',
    ],
    step3TechnicalConcept: [
      'Propriedades fundamentais (a ≠ 0): a⁰ = 1; a¹ = a; a⁻ⁿ = 1/aⁿ; aᵐ · aⁿ = aᵐ⁺ⁿ; aᵐ / aⁿ = aᵐ⁻ⁿ; (aᵐ)ⁿ = aᵐ·ⁿ; (a·b)ⁿ = aⁿ·bⁿ.',
      'Raízes: ⁿ√(aᵐ) = a^(m/n) (para a ≥ 0). √(a·b) = √a · √b (mas ATENÇÃO: √(a + b) ≠ √a + √b!).',
      'Notação científica e Ordem de Grandeza: N = a × 10ⁿ (1 ≤ |a| < 10). Ponto de corte padrão de ordem de grandeza: √10 ≈ 3,16. Se a < 3,16, a ordem de grandeza é 10ⁿ; se a ≥ 3,16, arredonda-se para 10ⁿ⁺¹.',
    ],
    step4WorkedExamples: [
      {
        title: 'Divisão de potências de 10 em cálculo de comprimento de onda (Física E9)',
        problem: 'Calcule λ = (3,0 × 10⁸) ÷ (1,5 × 10¹⁰), deixando em notação científica e decimal.',
        steps: [
          'Linha 1 [Separar coeficientes e potências de 10]: (3,0 ÷ 1,5) × (10⁸ ÷ 10¹⁰).',
          'Linha 2 [Dividir coeficientes]: 3,0 ÷ 1,5 = 2,0.',
          'Linha 3 [Subtrair expoentes na divisão de mesma base]: 10⁸⁻¹⁰ = 10⁻².',
          'Linha 4 [Converter para decimal se pedido]: 2,0 × 10⁻² = 2,0 × 0,01 = 0,02 m.',
        ],
        finalAnswer: '2,0 × 10⁻² m (ou 0,02 m).',
      },
      {
        title: 'Conversão para notação científica e ordem de grandeza',
        problem: 'Escreva 0,00045 m e 48.000.000 Pa em notação científica e dê a ordem de grandeza de cada um.',
        steps: [
          'Linha 1 [0,00045]: Mover a vírgula 4 casas para a direita até obter 4,5 (entre 1 e 10) → expoente diminui 4 → 4,5 × 10⁻⁴ m.',
          'Linha 2 [Ordem de grandeza de 4,5 × 10⁻⁴]: Como 4,5 ≥ 3,16, sobe 1 no expoente → 10⁻⁴⁺¹ = 10⁻³ m.',
          'Linha 3 [48.000.000]: Mover a vírgula 7 casas para a esquerda até 4,8 → expoente aumenta 7 → 4,8 × 10⁷ Pa.',
          'Linha 4 [Ordem de grandeza de 4,8 × 10⁷]: Como 4,8 ≥ 3,16, sobe 1 no expoente → 10⁸ Pa.',
        ],
        finalAnswer: '4,5 × 10⁻⁴ m (OG: 10⁻³ m) e 4,8 × 10⁷ Pa (OG: 10⁸ Pa).',
      },
      {
        title: 'Raiz quadrada em fórmula de velocidade de queda (v = √(2gh))',
        problem: 'Calcule v = √(2 × 10 × 20) m/s.',
        steps: [
          'Linha 1 [Multiplicar dentro da raiz]: 2 × 10 × 20 = 400.',
          'Linha 2 [Fatorar em quadrado perfeito × potência de 10]: 400 = 4 × 100 = 2² × 10².',
          'Linha 3 [Extrair raiz]: √400 = √4 × √100 = 2 × 10 = 20 m/s.',
        ],
        finalAnswer: 'v = 20 m/s.',
      },
    ],
    step5IndustryApplication: {
      dailyLife:
        'Calcular área de um piso quadrado (L²), medir tamanho de bactérias em micrômetros (10⁻⁶ m) ou memória em gigabytes (10⁹ bytes).',
      petrobrasTranspetro:
        'Em Física e Química do nivelamento: Número de Avogadro (6,02 × 10²³ mol⁻¹), carga elementar (1,6 × 10⁻¹⁹ C), pressão em megapascal (1 MPa = 10⁶ Pa), vazão e velocidades ao quadrado na Energia Cinética (½mv²) e na perda de carga (Δh ∝ v²).',
    },
    step6FormulasAndUnits: [
      {
        expression: 'aᵐ · aⁿ = aᵐ⁺ⁿ  |  aᵐ / aⁿ = aᵐ⁻ⁿ  |  (aᵐ)ⁿ = aᵐ·ⁿ',
        description: 'Regras de potência de mesma base.',
        variables: [
          { symbol: 'a', meaning: 'Base (≠ 0 na divisão)', unit: 'número real' },
          { symbol: 'm, n', meaning: 'Expoentes', unit: 'número real' },
        ],
      },
      {
        expression: 'a⁻ⁿ = 1 / aⁿ  |  a⁰ = 1  |  √(a·b) = √a · √b',
        description: 'Expoente negativo, nulo e raiz de produto.',
        variables: [
          { symbol: 'a × 10ⁿ', meaning: 'Notação científica (1 ≤ a < 10)', unit: 'padrão técnico' },
        ],
      },
    ],
    step7VisualModel: {
      type: 'svg-diagram',
      preset: 'math-scientific-powers',
      caption: 'Escala visual de potências de 10 (de 10⁻⁶ micro a 10⁶ Mega) e movimento da vírgula na notação científica.',
    },
    step8ExamTraps: [
      'Expoente negativo NÃO deixa o número negativo! 10⁻² = +0,01 (e nunca -100!).',
      'Na divisão com expoente negativo no denominador, cuidado com o sinal: 10⁶ ÷ 10⁻³ = 10⁶⁻⁽⁻³⁾ = 10⁶⁺³ = 10⁹ (e não 10³!).',
      'NUNCA faça √(9 + 16) = √9 + √16 = 3 + 4 = 7! Primeiro some dentro da raiz: √25 = 5.',
    ],
    step9PracticePrompt:
      'Pratique propriedades de potências, raízes exatas e cálculos em notação científica.',
    step10SelfExplanationPrompt:
      'Explique com suas palavras: o que significa um expoente negativo como 10⁻³ e por que 10⁵ ÷ 10⁻² resulta em 10⁷?',
    reviewChecklist: [
      'Multiplicação mesma base → soma expoentes; divisão → subtrai expoentes.',
      'a⁻ⁿ = 1/aⁿ (inverte a fração, não muda o sinal do resultado).',
      'Notação científica: coeficiente a entre 1 e 9,999... × 10ⁿ.',
      'Vírgula para esquerda aumenta n; vírgula para direita diminui n.',
      '√(a + b) exige somar primeiro; só √(a·b) pode ser separado em √a · √b.',
    ],
  },
  {
    id: 'math-3',
    discipline: 'matematica',
    stageNumber: 3,
    title: 'Razão, Proporção e Regra de Três',
    subtitle: 'Razões entre grandezas, proporções, proporcionalidade direta e inversa, regra de três simples/composta e porcentagem',
    whyNow: 'É a ferramenta matemática mais usada em estequiometria, concentração, Lei de Boyle, prensas hidráulicas (Pascal) e cálculos de rendimento.',
    pdfPages: 'Nivelamento PetroLab · Base de Química E4/E6 e Física E2/E5/E7',
    pdfComparisonNote:
      'Módulo M3 constrói o raciocínio proporcional antes de introduzir fórmulas prontas de Física e Química, preparando também para Razão, Proporção, Regra de Três e Porcentagem dos editais.',
    subtopics: [
      {
        id: 'm3-razao-proporcao',
        title: 'Razão entre grandezas, proporção e propriedade fundamental',
        objective: 'Expressar comparações por divisão (razão) e verificar igualdade de razões (proporção).',
        prerequisite: 'Frações e multiplicação/divisão (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm3-direta-inversa',
        title: 'Grandezas diretamente e inversamente proporcionais',
        objective: 'Identificar se duas grandezas variam no mesmo sentido (direta) ou em sentidos opostos (inversa) antes de montar a conta.',
        prerequisite: 'Razão e proporção.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
        secondExplanation: {
          triggerHint: 'Como ter certeza se uma regra de três é direta ou inversa?',
          explanation:
            'Faça sempre a pergunta física de bom senso antes de multiplicar: "Se eu DOBRAR a grandeza A, a grandeza B dobra também (DIRETA) ou cai pela metade (INVERSA)?". Ex.: mais tempo bombando → mais volume transferido (Direta). Mais velocidade na mesma viagem → menos tempo gasto (Inversa!).',
          example: 'Vazão dupla no mesmo tempo = volume duplo (Direta). Área dupla para mesma força = pressão cai à metade (Inversa).',
        },
      },
      {
        id: 'm3-regra-tres-simples',
        title: 'Regra de três simples (direta e inversa) e composta introdutória',
        objective: 'Montar e resolver problemas com 2 ou 3 grandezas identificando corretamente quais colunas se invertem.',
        prerequisite: 'Identificação de proporcionalidade direta vs inversa.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm3-porcentagem',
        title: 'Porcentagem aplicada a aumentos, descontos, rendimento e pureza',
        objective: 'Calcular porcentagens e fatores multiplicativos (1 + i e 1 - i) em misturas, pureza e rendimento industrial.',
        prerequisite: 'Frações com denominador 100 e decimais (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
    ],
    step1DiagnosticIntro:
      'Checagem rápida de M3: identifique se você distingue proporcionalidade direta de inversa e calcula porcentagens corretamente.',
    step2SimpleExplanation: [
      'Razão é simplesmente a divisão entre duas grandezas para compará-las (a/b). Por exemplo, se percorro 120 km em 2 horas, a razão é 120/2 = 60 km por hora. Quando igualamos duas razões (a/b = c/d), temos uma PROPORÇÃO.',
      'Duas grandezas são DIRETAMENTE proporcionais quando multiplicar uma por um fator multiplica a outra pelo mesmo fator (ex.: 2× mais massa de soluto na mesma receita exige 2× mais volume de solvente). Nesse caso, a razão y/x é constante, e na regra de três multiplicamos "cruzado".',
      'Duas grandezas são INVERSAMENTE proporcionais quando dobrar uma reduz a outra à metade (ex.: dobrar a velocidade divide o tempo pela metade; dobrar o nº de bombas iguais divide o tempo de enchimento pela metade). Nesse caso, o PRODUTO x·y é constante, e na regra de três invertemos uma das frações antes de multiplicar cruzado (ou multiplicamos em linha!).',
      'Na regra de três composta (3 ou mais grandezas), fixamos a coluna da incógnita x e comparamos cada outra coluna SEPARADAMENTE com a coluna de x: se for direta, mantém a fração; se for inversa, inverte a fração. Depois igualamos a razão de x ao produto das demais.',
      'Porcentagem p% é apenas a fração p/100 (ex.: 20% = 0,20). Aumentar 20% equivale a multiplicar por 1,20; reduzir 20% (ou ter 80% de pureza/rendimento) equivale a multiplicar por 0,80.',
    ],
    step3TechnicalConcept: [
      'Propriedade fundamental das proporções: a/b = c/d ⇔ a·d = b·c (produto dos extremos = produto dos meios).',
      'Regra de 3 simples direta: x₁/x₂ = y₁/y₂. Regra de 3 simples inversa: x₁·y₁ = x₂·y₂ (logo x₁/x₂ = y₂/y₁).',
      'Regra de 3 composta: se x é diretamente proporcional a A e inversamente proporcional a B, então x₁/x₂ = (A₁/A₂) · (B₂/B₁).',
      'Fator percentual: Aumento de i% → Valor × (1 + i/100). Desconto/Redução de i% → Valor × (1 - i/100). ATENÇÃO: aumentos ou descontos sucessivos se multiplicam, não se somam!',
    ],
    step4WorkedExamples: [
      {
        title: 'Regra de três simples INVERSA: bombeamento com mais bombas',
        problem:
          'Duas bombas idênticas enchem um tanque de lastro em 6 horas. Se ligarmos 3 bombas iguais às primeiras, em quanto tempo o tanque ficará cheio?',
        steps: [
          'Linha 1 [Analisar sentido]: Mais bombas trabalhando → MENOS tempo necessário (grandezas INVERSAMENTE proporcionais).',
          'Linha 2 [Montar produto constante]: N₁ · t₁ = N₂ · t₂ (ou inverter a razão das bombas).',
          'Linha 3 [Substituir valores]: 2 bombas × 6 h = 3 bombas × t₂ → 12 = 3 · t₂.',
          'Linha 4 [Resolver]: t₂ = 12 ÷ 3 = 4 horas.',
        ],
        finalAnswer: '3 bombas enchem o tanque em 4 horas.',
      },
      {
        title: 'Regra de três composta introdutória: produção em linha',
        problem:
          'Se 4 máquinas idênticas produzem 200 válvulas em 5 dias, quantas válvulas serão produzidas por 6 máquinas trabalhando durante 10 dias?',
        steps: [
          'Linha 1 [Isolar a grandeza procurada — Válvulas]: 200 / x.',
          'Linha 2 [Comparar Máquinas vs Válvulas]: Mais máquinas → Mais válvulas (DIRETA → mantém 4/6).',
          'Linha 3 [Comparar Dias vs Válvulas]: Mais dias → Mais válvulas (DIRETA → mantém 5/10).',
          'Linha 4 [Igualar e resolver]: 200 / x = (4/6) × (5/10) = 20/60 = 1/3 → x = 200 × 3 = 600 válvulas.',
        ],
        finalAnswer: 'Serão produzidas 600 válvulas.',
      },
      {
        title: 'Porcentagem aplicada à composição de mistura e redução percentual',
        problem:
          'Em uma amostra de 400 kg de minério com 75% de pureza, qual a massa pura? Se um preço ou vazão de 200 unidades sofre aumento de 10% e depois redução de 10%, volta a 200?',
        steps: [
          'Linha 1 [Pureza]: 75% de 400 kg = 0,75 × 400 kg = 300 kg de minério puro.',
          'Linha 2 [Aumento de 10%]: 200 × 1,10 = 220.',
          'Linha 3 [Redução de 10% sobre o novo valor]: 220 × 0,90 = 198 (NÃO volta a 200, pois 10% foi aplicado sobre 220!).',
        ],
        finalAnswer: '300 kg de minério puro · Valor após +10% e -10% = 198 (queda líquida de 1%).',
      },
    ],
    step5IndustryApplication: {
      dailyLife:
        'Ajustar receita de cozinha, calcular rendimento de combustível (km/L) e conferir descontos sucessivos em compras.',
      petrobrasTranspetro:
        'Toda a estequiometria (massa de reagente vs produto), Lei de Boyle (P₁V₁ = P₂V₂, inversa!), Prensa de Pascal (F₁/A₁ = F₂/A₂, direta!), pureza de calcário/gás e rendimento de reatores usam diretamente regra de três e porcentagem.',
    },
    step6FormulasAndUnits: [
      {
        expression: 'Direta: A₁ / B₁ = A₂ / B₂  |  Inversa: A₁ · B₁ = A₂ · B₂',
        description: 'Relações de proporcionalidade direta (razão constante) e inversa (produto constante).',
        variables: [
          { symbol: 'A, B', meaning: 'Grandezas comparadas em dois cenários', unit: 'unidades consistentes em cada coluna' },
        ],
      },
      {
        expression: 'p% de X = (p / 100) · X',
        description: 'Cálculo percentual direto.',
        variables: [
          { symbol: 'p', meaning: 'Taxa percentual', unit: '%' },
        ],
      },
    ],
    step7VisualModel: {
      type: 'svg-diagram',
      preset: 'math-proportion-arrows',
      caption: 'Método das setas para Regra de Três Direta (mesmo sentido) vs Inversa (setas invertidas / produto constante).',
    },
    step8ExamTraps: [
      'Multiplicar cruzado por reflexo em regra de três INVERSA! Sempre verifique o sentido físico antes de montar a conta.',
      'Achar que subir 20% e depois cair 20% volta ao valor original: 1,20 × 0,80 = 0,96 (fica 4% menor!).',
      'Misturar unidades diferentes na mesma coluna da regra de três (ex.: colocar minutos em cima e horas embaixo).',
    ],
    step9PracticePrompt:
      'Pratique identificação de grandezas diretas/inversas, regra de três simples e composta e porcentagens.',
    step10SelfExplanationPrompt:
      'Explique com suas palavras: como descobrir se duas grandezas são diretamente ou inversamente proporcionais, e o que muda na hora de montar a equação?',
    reviewChecklist: [
      'Direta: dobrar uma dobra a outra (razão constante → multiplica cruzado).',
      'Inversa: dobrar uma divide a outra por 2 (produto constante → inverte uma fração).',
      'Regra de 3 composta: compare cada coluna com a da incógnita individualmente.',
      'Porcentagens sucessivas se multiplicam pelos fatores (1 ± i).',
    ],
  },
  {
    id: 'math-4',
    discipline: 'matematica',
    stageNumber: 4,
    title: 'Conversão de Unidades e Sistema Métrico',
    subtitle: 'SI, prefixos, comprimento, área, volume (m³/L/mL/cm³), massa, tempo, velocidade, temperatura e noções de pressão',
    whyNow: 'Quase metade dos erros em provas de Física e Química acontece por substituir mililitros onde pedia litros, km/h onde pedia m/s, ou °C onde pedia Kelvin.',
    pdfPages: 'Nivelamento PetroLab + PDF p. 51 e 54 (Sistema Internacional e Conversões)',
    pdfComparisonNote:
      'Módulo M4 ensina conversão por fatores e análise dimensional (sem decorar "escadinhas" cegas) e prepara diretamente para Física E1/E5/E6 e Química E4/E6.',
    subtopics: [
      {
        id: 'm4-si-prefixos',
        title: 'Sistema Internacional (SI) e prefixos (k, h, da, d, c, m, μ, M)',
        objective: 'Traduzir qualquer prefixo métrico pelo seu fator de potência de 10 sem decorar escadas mecanicamente.',
        prerequisite: 'Potências de 10 e notação científica (M2).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
      },
      {
        id: 'm4-comprimento-area-volume',
        title: 'Comprimento, área, volume e equivalências m³ ↔ L ↔ mL ↔ cm³',
        objective: 'Converter unidades lineares (×10), de área (×10²) e de volume (×10³), dominando 1 m³ = 1.000 L e 1 cm³ = 1 mL.',
        prerequisite: 'Potenciação (M2) e prefixos do SI.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
        secondExplanation: {
          triggerHint: 'Por que 1 m² tem 10.000 cm² (e não 100) e 1 m³ tem 1.000.000 cm³?',
          explanation:
            'Em 1 metro cabem 100 cm. Um quadrado de 1 m × 1 m mede 100 cm × 100 cm = 10.000 cm² (10² × 10² = 10⁴). Um cubo de 1 m × 1 m × 1 m mede 100 cm × 100 cm × 100 cm = 1.000.000 cm³ (10⁶ cm³). E como 1 L = 1.000 cm³ (= 1 dm³), cabem exatamente 1.000 litros em 1 m³!',
          example: '2,5 m³ = 2,5 × 1.000 L = 2.500 L · 500 mL = 500 cm³ = 0,5 L.',
        },
      },
      {
        id: 'm4-massa-tempo-velocidade',
        title: 'Massa (t, kg, g, mg), tempo (s, min, h) e velocidade (km/h ↔ m/s)',
        objective: 'Converter massa, tempo (base 60!) e velocidade usando análise de fatores.',
        prerequisite: 'Multiplicação/divisão por 1.000, 60 e 3,6.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
      },
      {
        id: 'm4-temperatura-pressao-dimensional',
        title: 'Temperatura (°C ↔ K), noções de pressão e análise dimensional',
        objective: 'Converter °C ↔ K, ler tabelas de equivalência de pressão e checar coerência de unidades antes de calcular.',
        prerequisite: 'Regra de três e expressões simples (M1/M3).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
      },
    ],
    step1DiagnosticIntro:
      'Checagem rápida de M4: avalie se você converte litros/m³, km/h ↔ m/s, minutos/horas e °C ↔ K sem tropeçar em fatores 10, 60 ou 1.000.',
    step2SimpleExplanation: [
      'Prefixos não são mistério: cada letra antes da unidade apenas substitui uma potência de 10! Quilo (k) = 1.000 = 10³; Mega (M) = 1.000.000 = 10⁶; Hecto (h) = 100; Deca (da) = 10; Deci (d) = 0,1 = 10⁻¹; Centi (c) = 0,01 = 10⁻²; Mili (m) = 0,001 = 10⁻³; Micro (μ) = 10⁻⁶.',
      'Método lógico sem decorar escada cega: "Para ir de uma unidade MAIOR para uma MENOR, o número precisa FICAR MAIOR (MULTIPLICA). Para ir de uma unidade MENOR para uma MAIOR, o número precisa FICAR MENOR (DIVIDE)". Ex.: 2 km em metros → m é menor que km, então multiplica por 1.000 = 2.000 m.',
      'Em volume, memorize as duas pontes de ouro: 1 m³ = 1.000 L (um cubo de 1 m de lado cabe mil caixinhas de 1 L) e 1 L = 1.000 mL = 1.000 cm³ (ou seja, 1 mL = 1 cm³!).',
      'Tempo NÃO é base 10, é base 60! 1 hora = 60 min = 3.600 s. Daí nasce a conversão de velocidade: 1 km/h = 1.000 m / 3.600 s = 1/3,6 m/s. Logo: km/h → m/s DIVIDE por 3,6; m/s → km/h MULTIPLICA por 3,6.',
      'Para temperatura em Química e Física (gases e termodinâmica): T(K) = T(°C) + 273 (ou 273,15 quando especificado). E nunca misture unidades incompatíveis numa mesma fórmula (análise dimensional)!',
    ],
    step3TechnicalConcept: [
      'Unidades fundamentais do SI mais usadas no nivelamento: comprimento (m), massa (kg), tempo (s), temperatura termodinâmica (K), corrente elétrica (A), quantidade de matéria (mol).',
      'Fatores de conversão lineares/área/volume: se 1 m = 10² cm, então 1 m² = (10² cm)² = 10⁴ cm² e 1 m³ = (10² cm)³ = 10⁶ cm³ = 1.000 dm³ = 1.000 L.',
      'Massa: 1 tonelada (t) = 1.000 kg; 1 kg = 1.000 g; 1 g = 1.000 mg.',
      'Tabela de referência de Pressão (unidade SI: Pascal, 1 Pa = 1 N/m²): 1 kPa = 1.000 Pa = 10³ Pa; 1 MPa = 1.000.000 Pa = 10⁶ Pa; 1 bar = 100.000 Pa = 10⁵ Pa = 100 kPa; 1 atm ≈ 101.325 Pa ≈ 101,3 kPa (em muitas questões arredondada para 10⁵ Pa = 100 kPa quando informado no enunciado); 1 MPa = 10 bar.',
      'Análise dimensional prática: antes de substituir valores, verifique se as unidades se cancelam gerando a unidade pedida. Ex.: Velocidade (m/s) × Tempo (s) = Distância (m). Nunca multiplique km/h por segundos sem converter antes!',
    ],
    step4WorkedExamples: [
      {
        title: 'Conversão de área e volume sem escada mecânica',
        problem: 'Converta (a) 250 mL para litros e para m³; (b) 0,04 m² para cm².',
        steps: [
          'Linha 1 [(a) mL → L]: Litro é 1.000× maior que mL, logo dividimos por 1.000 → 250 mL ÷ 1.000 = 0,25 L.',
          'Linha 2 [(a) L → m³]: m³ é 1.000× maior que L, logo dividimos novamente por 1.000 → 0,25 ÷ 1.000 = 0,00025 m³ = 2,5 × 10⁻⁴ m³.',
          'Linha 3 [(b) m² → cm²]: Como 1 m = 100 cm, então 1 m² = 100 × 100 = 10.000 cm². Como cm² é menor, multiplicamos → 0,04 × 10.000 = 400 cm².',
        ],
        finalAnswer: '250 mL = 0,25 L = 2,5 × 10⁻⁴ m³ · 0,04 m² = 400 cm².',
      },
      {
        title: 'Conversão de vazão industrial com análise dimensional',
        problem: 'Uma bomba opera com vazão de 72 m³/h. Converta essa vazão para L/s usando fatores de conversão.',
        steps: [
          'Linha 1 [Escrever a unidade com fração]: Q = 72 m³ / 1 h.',
          'Linha 2 [Converter numerador (m³ → L) multiplicando por 1.000]: 72 × 1.000 L = 72.000 L.',
          'Linha 3 [Converter denominador (1 h → s)]: 1 h = 60 min × 60 s/min = 3.600 s.',
          'Linha 4 [Dividir e checar unidade]: Q = 72.000 L / 3.600 s = 20 L/s.',
        ],
        finalAnswer: '72 m³/h = 20 L/s.',
      },
      {
        title: 'Conversão de pressão (tabela de referência) e temperatura',
        problem: 'Um vaso opera a 2,5 bar e 77 °C. Expresse em kPa e em Kelvin (adote K = °C + 273).',
        steps: [
          'Linha 1 [bar → kPa]: Pela tabela de referência, 1 bar = 100 kPa. Logo 2,5 bar × 100 = 250 kPa.',
          'Linha 2 [°C → K]: T(K) = 77 + 273 = 350 K.',
        ],
        finalAnswer: 'Pressão = 250 kPa · Temperatura = 350 K.',
      },
    ],
    step5IndustryApplication: {
      dailyLife:
        'Converter velocidade do carro (90 km/h ÷ 3,6 = 25 m/s), dosar remédio em mL (= cm³) e calcular conta de água em m³ (1 m³ = 1.000 L).',
      petrobrasTranspetro:
        'Na instrumentação e operação de dutos (edital Transpetro Dutos e Terminais e Petrobras Operação), um mesmo painel mistura vazão em m³/h, pressão em bar ou kgf/cm² e diâmetro em mm/cm, enquanto as equações físicas exigem m³/s, Pa e m.',
    },
    step6FormulasAndUnits: [
      {
        expression: '1 m³ = 1.000 L  |  1 L = 1.000 mL = 1.000 cm³  |  1 mL = 1 cm³',
        description: 'Equivalências universais de volume.',
        variables: [
          { symbol: 'm³', meaning: 'Metro cúbico (SI)', unit: '10⁶ cm³' },
        ],
      },
      {
        expression: 'v(m/s) = v(km/h) ÷ 3,6  |  T(K) = T(°C) + 273  |  1 bar = 10⁵ Pa = 100 kPa',
        description: 'Conversões essenciais de velocidade, temperatura absoluta e pressão.',
        variables: [
          { symbol: '3,6', meaning: 'Razão 3.600 s / 1.000 m', unit: 'fator exato' },
        ],
      },
    ],
    step7VisualModel: {
      type: 'svg-diagram',
      preset: 'math-unit-conversions',
      caption: 'Mapa lógico de fatores (sem escada decorada): 1D (×10), 2D (×100), 3D (×1.000), Tempo (×60) e Tabela de Pressão.',
    },
    step8ExamTraps: [
      'Achar que 1,5 horas = 1 hora e 50 minutos! Na verdade 0,5 h = 30 min, portanto 1,5 h = 1 hora e 30 minutos (90 min).',
      'Multiplicar km/h por 3,6 ao tentar converter para m/s (o número em m/s é sempre MENOR que em km/h — portanto divide por 3,6!).',
      'Substituir temperatura em °C diretamente nas fórmulas de gases e termodinâmica em vez de converter para Kelvin.',
    ],
    step9PracticePrompt:
      'Pratique conversões passo a passo com unidades explícitas antes de avançar para manipulação algébrica de fórmulas.',
    step10SelfExplanationPrompt:
      'Explique com suas palavras: por que 1 m³ equivale a 1.000 litros, e por que 1,5 h equivale a 90 minutos e não 150 minutos?',
    reviewChecklist: [
      'Unidade maior → menor: multiplica. Unidade menor → maior: divide.',
      '1 m³ = 1.000 L · 1 L = 1.000 mL = 1.000 cm³ · 1 t = 1.000 kg.',
      'km/h ÷ 3,6 = m/s · m/s × 3,6 = km/h.',
      'T(K) = T(°C) + 273 · ΔT(K) = ΔT(°C).',
      '1 bar = 100 kPa = 10⁵ Pa · 1 MPa = 1.000 kPa = 10 bar.',
    ],
  },
  {
    id: 'math-5',
    discipline: 'matematica',
    stageNumber: 5,
    title: 'Equações do 1º Grau e Manipulação de Fórmulas',
    subtitle: 'Princípio de equivalência, equações com parênteses/frações, isolamento de variáveis via operação inversa e aplicação em fórmulas',
    whyNow: 'Fecha o nivelamento matemático garantindo que você saiba isolar qualquer variável (m, V, t, A, p, v) em fórmulas de Química e Física sem decorar 3 versões da mesma equação.',
    pdfPages: 'Nivelamento PetroLab · Ponte direta para Química E4/E6 e Física E2–E8',
    pdfComparisonNote:
      'Módulo M5 ensina transposição justificada pelo princípio de equivalência (operação inversa nos dois lados da balança) e aplica progressivamente às fórmulas básicas do curso.',
    subtopics: [
      {
        id: 'm5-igualdade-equacoes',
        title: 'Igualdade, princípio de equivalência, incógnita e equação do 1º grau',
        objective: 'Resolver equações do 1º grau aplicando a mesma operação inversa nos dois membros da igualdade.',
        prerequisite: 'Regras de sinais e operações (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
        secondExplanation: {
          triggerHint: 'Por que NÃO devemos apenas decorar "passa trocando o sinal"?',
          explanation:
            'Uma equação é uma balança equilibrada: se você subtrair 5 dos dois pratos, ou dividir os dois pratos por 3, o equilíbrio continua! Em 3x + 5 = 20: primeiro subtraímos 5 dos dois lados (3x = 15), depois dividimos os dois lados por 3 (x = 5). Isso evita o erro clássico de trocar o sinal na divisão (ex.: passar 3 multiplicando para -3 dividido!).',
          example: 'Em -2x = 10: dividimos ambos os lados por -2 → x = 10 / (-2) = -5 (o -2 NÃO vira +2!).',
        },
      },
      {
        id: 'm5-parenteses-fracoes',
        title: 'Equações do 1º grau com parênteses e frações simples',
        objective: 'Aplicar propriedade distributiva e eliminar denominadores simples antes de isolar a incógnita.',
        prerequisite: 'Equações simples e MMC/frações (M1).',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm5-isolar-variaveis',
        title: 'Isolar variáveis em fórmulas literais (transposição justificada)',
        objective: 'Reorganizar fórmulas com letras (como ρ = m/V ou Q = A·v) para encontrar qualquer grandeza pedida.',
        prerequisite: 'Princípio de equivalência e multiplicação/divisão inversa.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
      {
        id: 'm5-aplicacao-formulas',
        title: 'Substituição, conferência e interpretação com unidades (ρ, C, v_m, p, Q, P)',
        objective: 'Substituir valores com unidades compatíveis, conferir o resultado na equação original e interpretar o sentido físico.',
        prerequisite: 'Conversão de unidades (M4) e isolamento de variáveis.',
        priorityOperacao: 'essencial',
        priorityDutos: 'essencial',
        originOperacao: 'pré-requisito matemático/físico/químico',
        originDutos: 'pré-requisito matemático/físico/químico',
      },
    ],
    step1DiagnosticIntro:
      'Checagem rápida de M5: avalie sua segurança ao resolver equações do 1º grau com parênteses/frações e ao isolar letras em fórmulas físicas.',
    step2SimpleExplanation: [
      'Uma equação é uma afirmação de equilíbrio com uma incógnita (valor desconhecido, como x). Resolver é descobrir o número que torna os dois lados exatamente iguais.',
      'Princípio de Equivalência (Regra da Balança): o que você fizer de um lado do sinal de igual (=), faça exatamente igual do outro lado para manter a igualdade verdadeira! Para desfazer uma soma (+a), subtraia a dos dois lados; para desfazer uma multiplicação (·k), divida os dois lados por k (com k ≠ 0).',
      'Em equações com parênteses, aplique primeiro a distributiva: a·(b + c) = a·b + a·c (cuidado com sinais negativos antes do parêntese!). Em equações com frações simples, multiplique ambos os lados pelo denominador (ou MMC) para trabalhar só com inteiros.',
      'Isolar uma letra numa fórmula segue EXATAMENTE o mesmo princípio! Em ρ = m / V, se quisermos isolar m, multiplicamos os dois lados por V → m = ρ · V. Se quisermos isolar V, partimos de m = ρ · V e dividimos os dois lados por ρ → V = m / ρ. Não precisa decorar três triângulos diferentes!',
      'Sempre faça a conferência: substitua o valor encontrado na equação original (com unidades!) e veja se a igualdade fecha.',
    ],
    step3TechnicalConcept: [
      'Princípio aditivo: A = B ⇔ A + c = B + c. Princípio multiplicativo: A = B ⇔ A · c = B · c (para c ≠ 0).',
      'Distributiva: k(x - a) = k·x - k·a; atenção especial quando k < 0: -2(x - 3) = -2x + 6.',
      'Isolamento em fórmulas-chave (após entender a matemática acima): Densidade (ρ = m/V ⇒ m = ρ·V; V = m/ρ); Concentração (C = m/V ⇒ m = C·V); Velocidade média (v = Δx/Δt ⇒ Δx = v·Δt; Δt = Δx/v); Pressão (p = F/A ⇒ F = p·A; A = F/p); Vazão (Q = V/Δt ou Q = A·v ⇒ v = Q/A); Potência (P = W/Δt ⇒ W = P·Δt).',
    ],
    step4WorkedExamples: [
      {
        title: 'Equação do 1º grau com parênteses e sinal negativo (passo a passo)',
        problem: 'Resolva a equação 5(x - 2) - 2(x - 4) = 13 e confira a resposta.',
        steps: [
          'Linha 1 [Distributiva]: 5x - 10 - 2x + 8 = 13 (atenção: -2 × (-4) = +8!).',
          'Linha 2 [Agrupar termos semelhantes]: (5x - 2x) + (-10 + 8) = 13 → 3x - 2 = 13.',
          'Linha 3 [Operação inversa — somar 2 nos dois membros]: 3x - 2 + 2 = 13 + 2 → 3x = 15.',
          'Linha 4 [Operação inversa — dividir ambos os membros por 3]: 3x / 3 = 15 / 3 → x = 5.',
          'Linha 5 [Conferência]: 5(5 - 2) - 2(5 - 4) = 5(3) - 2(1) = 15 - 2 = 13 (Verdadeiro!).',
        ],
        finalAnswer: 'x = 5.',
      },
      {
        title: 'Equação do 1º grau com fração simples',
        problem: 'Resolva (x + 4) / 3 = 6.',
        steps: [
          'Linha 1 [Operação inversa da divisão por 3 — multiplicar os dois lados por 3]: ((x + 4) / 3) × 3 = 6 × 3 → x + 4 = 18.',
          'Linha 2 [Operação inversa da soma por 4 — subtrair 4 dos dois lados]: x + 4 - 4 = 18 - 4 → x = 14.',
          'Linha 3 [Conferência]: (14 + 4) / 3 = 18 / 3 = 6 (Confere!).',
        ],
        finalAnswer: 'x = 14.',
      },
      {
        title: 'Isolando variável e checando unidades em fórmula de vazão (Q = A · v)',
        problem:
          'Um duto possui área transversal A = 0,05 m² e transporta óleo com vazão volumétrica Q = 0,15 m³/s. Isole a velocidade v na fórmula Q = A · v e calcule o resultado com unidade.',
        steps: [
          'Linha 1 [Fórmula base]: Q = A · v.',
          'Linha 2 [Isolar v — dividir ambos os lados por A]: Q / A = (A · v) / A → v = Q / A.',
          'Linha 3 [Substituir valores com unidades]: v = (0,15 m³/s) / (0,05 m²).',
          'Linha 4 [Calcular e simplificar unidades]: 0,15 ÷ 0,05 = 3,0; m³/m² = m → v = 3,0 m/s.',
          'Linha 5 [Conferência]: Q = 0,05 m² × 3,0 m/s = 0,15 m³/s (Confere!).',
        ],
        finalAnswer: 'v = 3,0 m/s.',
      },
    ],
    step5IndustryApplication: {
      dailyLife:
        'Calcular quanto tempo uma viagem leva isolando Δt em v = Δx/Δt (Δt = Δx/v) ou quanto custa cada unidade em um pacote.',
      petrobrasTranspetro:
        'Na operação de terminais e laboratórios, raramente a prova pede apenas o valor direto da fórmula! Ela dá a pressão p e a força F e pede a área A (p = F/A → A = F/p), ou dá a concentração C e o volume V e pede a massa m (C = m/V → m = C·V), ou dá a potência P e o tempo Δt e pede a energia W (W = P·Δt).',
    },
    step6FormulasAndUnits: [
      {
        expression: 'Q = A · v ⇒ v = Q / A  |  p = F / A ⇒ A = F / p',
        description: 'Exemplos de isolamento via divisão inversa nos dois membros.',
        variables: [
          { symbol: 'Q', meaning: 'Vazão volumétrica', unit: 'm³/s' },
          { symbol: 'A', meaning: 'Área da seção', unit: 'm²' },
          { symbol: 'v', meaning: 'Velocidade média', unit: 'm/s' },
          { symbol: 'p, F', meaning: 'Pressão (Pa) e Força (N)', unit: 'SI' },
        ],
      },
      {
        expression: 'ρ = m / V ⇒ m = ρ · V  |  C = m / V ⇒ m = C · V  |  P = W / Δt ⇒ W = P · Δt',
        description: 'Aplicações em densidade, concentração e potência.',
        variables: [
          { symbol: 'ρ', meaning: 'Massa específica', unit: 'kg/m³ ou g/cm³' },
          { symbol: 'C', meaning: 'Concentração comum', unit: 'g/L' },
          { symbol: 'P', meaning: 'Potência', unit: 'W (J/s)' },
        ],
      },
    ],
    step7VisualModel: {
      type: 'svg-diagram',
      preset: 'math-equation-balance',
      caption: 'Princípio da Balança na resolução de equações do 1º grau e isolamento de incógnita em fórmulas.',
    },
    step8ExamTraps: [
      'Achar que ao "passar um número multiplicando para o outro lado dividindo", ele também troca de sinal (+ para -). Na divisão, o sinal do fator NÃO muda: -4x = 12 → divide os dois lados por -4 → x = 12 / (-4) = -3.',
      'Esquecer de multiplicar o segundo termo dentro do parêntese na distributiva: 2(x + 3) = 2x + 6 (e não 2x + 3!).',
      'Ao isolar o DENOMINADOR (ex.: V em ρ = m/V), achar que V = ρ/m! Primeiro multiplique os dois lados por V (ρ·V = m) e só então divida por ρ (V = m/ρ).',
    ],
    step9PracticePrompt:
      'Resolva as equações progressivas e os problemas de manipulação de fórmulas de Química e Física antes da avaliação final de M5.',
    step10SelfExplanationPrompt:
      'Explique com suas palavras: como a ideia de "manter a balança equilibrada" explica por que -3x = 12 resulta em x = -4, e como isolar V em ρ = m / V?',
    reviewChecklist: [
      'Equação é igualdade equilibrada: aplique a mesma operação inversa nos dois lados.',
      'Resolva primeiro parênteses (cuidado com sinal negativo fora!) e denominadores.',
      'Ao dividir os dois lados por um coeficiente negativo, o sinal acompanha o divisor.',
      'Para isolar uma letra que está no denominador, multiplique os dois lados por ela primeiro.',
      'Substitua o resultado na equação original com unidades para conferir.',
    ],
  },
];

export interface MathFoundationTopic {
  id: string;
  label: string;
  moduleNumber: number;
  moduleCode: string;
}

export const MATH_STAGE1_GUIDE = {
  title: 'Etapa 1 — Fundamentos matemáticos',
  priority: 'Essencial',
  objective: 'Conseguir resolver cálculos de Física e Química sem travar na Matemática.',
  topics: [
    { id: 'op-fracoes', label: 'Operações básicas e frações', moduleNumber: 1, moduleCode: 'M1' },
    { id: 'pot-rad', label: 'Potenciação e radiciação', moduleNumber: 2, moduleCode: 'M2' },
    { id: 'regra-tres', label: 'Regra de três', moduleNumber: 3, moduleCode: 'M3' },
    { id: 'razao-prop', label: 'Razão e proporção', moduleNumber: 3, moduleCode: 'M3' },
    { id: 'conv-unidades', label: 'Conversão de unidades', moduleNumber: 4, moduleCode: 'M4' },
    { id: 'eq-1grau', label: 'Equações do primeiro grau', moduleNumber: 5, moduleCode: 'M5' },
  ] satisfies MathFoundationTopic[],
} as const;

