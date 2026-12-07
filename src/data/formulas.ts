import { FormulaLibraryItem } from '../types';

export const FORMULA_LIBRARY: FormulaLibraryItem[] = [
  // MATEMÁTICA BÁSICA (M1–M5)
  {
    id: 'form-m-fracoes',
    discipline: 'matematica',
    stageNumber: 1,
    title: 'Frações, Equivalência e Soma com Denominadores Diferentes',
    expression: 'a/b ± c/d = (a·d ± b·c) / (b·d)   |   (a/b) ÷ (c/d) = (a/b) · (d/c)',
    variables: [
      { symbol: 'a, c', meaning: 'Numeradores (partes tomadas)', unit: 'número real' },
      { symbol: 'b, d', meaning: 'Denominadores (partes em que o todo foi dividido, ≠ 0)', unit: 'número real ≠ 0' },
    ],
    whenToUse:
      'Para somar/subtrair razões com bases diferentes, calcular frações de capacidades de tanques ou resolver divisões envolvendo razões em Física e Química.',
    solvedExample: {
      statement: 'Um tanque recebeu 1/3 de sua capacidade pela manhã e 1/4 à tarde. Que fração total foi preenchida?',
      steps: [
        '1) Denominador comum (MMC de 3 e 4) = 12.',
        '2) Frações equivalentes: 1/3 = 4/12 e 1/4 = 3/12.',
        '3) Somar os numeradores mantendo o denominador: 4/12 + 3/12 = 7/12.',
      ],
      result: '7/12 da capacidade do tanque.',
    },
    commonMistakes: [
      'Somar os denominadores diretamente (1/3 + 1/4 ≠ 2/7!).',
      'Esquecer de inverter a segunda fração na divisão.',
    ],
    quickQuestion: {
      prompt: 'Quanto vale 2/5 + 1/2?',
      options: ['3/7', '9/10', '3/10', '2/10'],
      correctIndex: 1,
      explanation: 'Frações equivalentes com denominador 10: 4/10 + 5/10 = 9/10.',
    },
    pdfReference: 'Módulo M1 — Operações, Sinais e Frações',
  },
  {
    id: 'form-m-potencias',
    discipline: 'matematica',
    stageNumber: 2,
    title: 'Propriedades de Potências e Notação Científica',
    expression: 'aᵐ · aⁿ = aᵐ⁺ⁿ   |   aᵐ / aⁿ = aᵐ⁻ⁿ   |   (aᵐ)ⁿ = aᵐ·ⁿ   |   N = a × 10ⁿ (1 ≤ |a| < 10)',
    variables: [
      { symbol: 'a', meaning: 'Base ou mantissa (em notação científica, 1 ≤ |a| < 10)', unit: 'número real' },
      { symbol: 'm, n', meaning: 'Expoentes (inteiros ou racionais)', unit: 'adimensional' },
    ],
    whenToUse:
      'Em cálculos com Avogadro (10²³), pressões em Pa (10⁵), frequências em MHz/GHz (10⁶/10⁹), micro/nanopartículas (10⁻⁶/10⁻⁹) e áreas/volumes.',
    solvedExample: {
      statement: 'Simplifique a razão (6,0 × 10⁸) ÷ (1,5 × 10⁶).',
      steps: [
        '1) Dividir as mantissas: 6,0 ÷ 1,5 = 4,0.',
        '2) Subtrair os expoentes de 10: 10⁸ / 10⁶ = 10⁸⁻⁶ = 10².',
        '3) Juntar: 4,0 × 10² = 400.',
      ],
      result: '4,0 × 10² (400)',
    },
    commonMistakes: [
      'Multiplicar expoentes em vez de somar em 10³ · 10⁴ (resultado é 10⁷, não 10¹²).',
      'Errar sinal ao subtrair expoente negativo no denominador: 10⁸ / 10⁻² = 10⁸⁻⁽⁻²⁾ = 10¹⁰.',
    ],
    quickQuestion: {
      prompt: 'Quanto vale (3 × 10⁵) · (2 × 10⁻²)?',
      options: ['6 × 10⁻¹⁰', '6 × 10³', '5 × 10³', '6 × 10⁷'],
      correctIndex: 1,
      explanation: 'Multiplica-se 3×2 = 6 e somam-se os expoentes: 5 + (-2) = 3 → 6 × 10³.',
    },
    pdfReference: 'Módulo M2 — Potências e Notação Científica',
  },
  {
    id: 'form-m-proporcao',
    discipline: 'matematica',
    stageNumber: 3,
    title: 'Razão, Regra de Três (Direta/Inversa) e Porcentagem',
    expression: 'Direta: y₁/x₁ = y₂/x₂   |   Inversa: x₁·y₁ = x₂·y₂   |   p% de V = (p/100)·V',
    variables: [
      { symbol: 'x, y', meaning: 'Grandezas relacionadas', unit: 'unidades compatíveis' },
      { symbol: 'p%', meaning: 'Taxa percentual', unit: '% (por 100)' },
    ],
    whenToUse:
      'Para estequiometria, diluições, variações percentuais, rendimento de máquinas/reações e relação entre velocidade e tempo ou área e velocidade em dutos.',
    solvedExample: {
      statement: 'Um reservatório esvazia em 6 horas usando 2 bombas iguais. Em quanto tempo esvazia com 3 bombas iguais?',
      steps: [
        '1) Identificar a relação: mais bombas → MENOS tempo (inversamente proporcionais!).',
        '2) Produto constante: n₁ · t₁ = n₂ · t₂ → 2 · 6 = 3 · t₂.',
        '3) Dividir ambos os lados por 3: t₂ = 12 / 3 = 4 horas.',
      ],
      result: '4 horas',
    },
    commonMistakes: [
      'Aplicar multiplicação cruzada sem verificar antes se as grandezas são inversa ou diretamente proporcionais.',
      'Calcular aumento de 20% seguido de desconto de 20% achando que volta ao valor original (1,2 × 0,8 = 0,96 → redução líquida de 4%).',
    ],
    quickQuestion: {
      prompt: 'Se um reagente tem 80% de pureza e pesamos 250 g da amostra bruta, qual a massa pura de reagente?',
      options: ['170 g', '200 g', '220 g', '312,5 g'],
      correctIndex: 1,
      explanation: '80% de 250 g = 0,80 × 250 = 200 g.',
    },
    pdfReference: 'Módulo M3 — Razão, Proporção e Porcentagem',
  },
  {
    id: 'form-m-conversoes',
    discipline: 'matematica',
    stageNumber: 4,
    title: 'Conversões de Unidades e Escalas Industriais',
    expression: '1 m³ = 1.000 L = 10⁶ cm³   |   1 bar = 10⁵ Pa = 100 kPa   |   v(km/h) = 3,6 · v(m/s)',
    variables: [
      { symbol: 'k, M, m, μ', meaning: 'Quilo (10³), Mega (10⁶), mili (10⁻³), micro (10⁻⁶)', unit: 'prefixos SI' },
      { symbol: 'T(K)', meaning: 'Temperatura absoluta = T(°C) + 273,15', unit: 'K (kelvin)' },
    ],
    whenToUse:
      'Antes de substituir qualquer número em fórmulas de Física e Química, garantindo compatibilidade dimensional.',
    solvedExample: {
      statement: 'Converta uma vazão de 72 m³/h para litros por segundo (L/s).',
      steps: [
        '1) Converter numerador: 72 m³ × 1.000 L/m³ = 72.000 L.',
        '2) Converter denominador: 1 h = 3.600 s.',
        '3) Dividir: 72.000 L ÷ 3.600 s = 20 L/s.',
      ],
      result: '20 L/s',
    },
    commonMistakes: [
      'Converter m² para cm² multiplicando por 10² em vez de 10⁴ (ou m³ por 10³ em vez de 10⁶).',
      'Esquecer de dividir mL por 1.000 ao usar concentrações em g/L ou mol/L.',
    ],
    quickQuestion: {
      prompt: 'Quantos Pascal (Pa) equivalem a 2,5 bar?',
      options: ['2,5 × 10³ Pa', '2,5 × 10⁴ Pa', '2,5 × 10⁵ Pa', '2,5 × 10⁶ Pa'],
      correctIndex: 2,
      explanation: 'Como 1 bar = 10⁵ Pa, temos 2,5 bar = 2,5 × 10⁵ Pa (250 kPa).',
    },
    pdfReference: 'Módulo M4 e PDF p. 54',
  },
  {
    id: 'form-m-equacoes',
    discipline: 'matematica',
    stageNumber: 5,
    title: 'Equação do 1º Grau e Isolamento de Variáveis',
    expression: 'Se a·x + b = c (a ≠ 0) ⇒ x = (c - b) / a   |   Princípio da Equivalência',
    variables: [
      { symbol: 'x', meaning: 'Incógnita ou grandeza física/química a determinar', unit: 'conforme a fórmula' },
      { symbol: 'a, b, c', meaning: 'Coeficientes ou grandezas conhecidas', unit: 'compatíveis dimensionalmente' },
    ],
    whenToUse:
      'Para resolver equações lineares e isolar qualquer grandeza em fórmulas como ρ = m/V, p = ρ·g·h, Q = A·v, P·V = n·R·T e V = R·I.',
    solvedExample: {
      statement: 'Isole o volume V na fórmula da densidade ρ = m / V e calcule V para m = 1.700 kg e ρ = 850 kg/m³.',
      steps: [
        '1) Multiplicar ambos os lados por V (operação inversa da divisão): ρ · V = m.',
        '2) Dividir ambos os lados por ρ (ρ ≠ 0): V = m / ρ.',
        '3) Substituir com unidades: V = 1.700 kg / 850 kg/m³ = 2,0 m³.',
      ],
      result: 'V = 2,0 m³',
    },
    commonMistakes: [
      'Isolar uma variável do denominador apenas multiplicando pelo outro lado (errar fazendo V = m · ρ!).',
      'Esquecer de aplicar a propriedade distributiva em todos os termos dentro de parênteses.',
    ],
    quickQuestion: {
      prompt: 'Resolvendo 3·(x - 2) = 15, o valor de x é:',
      options: ['3', '5', '7', '17/3'],
      correctIndex: 2,
      explanation: '3x - 6 = 15 → somando 6: 3x = 21 → dividindo por 3: x = 7.',
    },
    pdfReference: 'Módulo M5 — Equações e Fórmulas',
  },

  // QUÍMICA
  {
    id: 'form-q-densidade',
    discipline: 'quimica',
    stageNumber: 1,
    title: 'Densidade / Massa Específica',
    expression: 'ρ = m / V',
    variables: [
      { symbol: 'ρ', meaning: 'Densidade ou massa específica', unit: 'kg/m³ (SI) ou g/cm³' },
      { symbol: 'm', meaning: 'Massa da amostra', unit: 'kg ou g' },
      { symbol: 'V', meaning: 'Volume ocupado', unit: 'm³ ou cm³ (1 mL = 1 cm³)' },
    ],
    whenToUse:
      'Para identificar substâncias puras, prever se dois líquidos imiscíveis ficam em cima ou embaixo na decantação e converter massa em volume de derivados de petróleo.',
    solvedExample: {
      statement: 'Um tanque recebe 1.700 kg de óleo diesel com volume de 2,0 m³. Qual a densidade do diesel em kg/m³ e g/cm³?',
      steps: [
        '1) ρ = m / V = 1.700 kg / 2,0 m³ = 850 kg/m³.',
        '2) Dividir por 1.000 para g/cm³: 850 / 1.000 = 0,85 g/cm³.',
      ],
      result: '850 kg/m³ (0,85 g/cm³)',
    },
    commonMistakes: [
      'Misturar massa em gramas com volume em litros e achar que o resultado é g/cm³ (1 L = 1.000 cm³!).',
      'Esquecer que 1 g/cm³ = 1.000 kg/m³.',
    ],
    quickQuestion: {
      prompt: 'Se 200 mL de etanol têm massa de 158 g, qual sua densidade em g/cm³?',
      options: ['0,79 g/cm³', '1,26 g/cm³', '7,90 g/cm³', '0,079 g/cm³'],
      correctIndex: 0,
      explanation: '200 mL = 200 cm³. Logo ρ = 158 / 200 = 0,79 g/cm³.',
    },
    pdfReference: 'PDF p. 53 e 64',
  },
  {
    id: 'form-q-concentracao',
    discipline: 'quimica',
    stageNumber: 4,
    title: 'Concentração Comum (C)',
    expression: 'C = m_soluto / V_solução',
    variables: [
      { symbol: 'C', meaning: 'Concentração comum', unit: 'g/L' },
      { symbol: 'm_soluto', meaning: 'Massa de soluto dissolvida', unit: 'g' },
      { symbol: 'V_solução', meaning: 'Volume total da solução', unit: 'L' },
    ],
    whenToUse: 'Quando precisamos relacionar a massa de soluto (em gramas) ao volume total de solução (em litros).',
    solvedExample: {
      statement: '20 g de NaCl são dissolvidos em água formando 500 mL de solução (PDF p. 99). Calcule C.',
      steps: [
        '1) Converter volume: 500 mL = 0,5 L.',
        '2) C = 20 g / 0,5 L = 40 g/L.',
      ],
      result: 'C = 40 g/L',
    },
    commonMistakes: [
      'Confundir Concentração Comum (massa do soluto / volume da solução) com Densidade (massa total da solução / volume da solução).',
      'Usar mL diretamente no denominador e responder em g/L.',
    ],
    quickQuestion: {
      prompt: 'Dissolvendo 15 g de sal em água para obter 250 mL de solução, qual a concentração comum?',
      options: ['3,75 g/L', '60 g/L', '15 g/L', '0,06 g/L'],
      correctIndex: 1,
      explanation: '250 mL = 0,25 L. Logo C = 15 / 0,25 = 60 g/L.',
    },
    pdfReference: 'PDF p. 99',
  },
  {
    id: 'form-q-molaridade',
    discipline: 'quimica',
    stageNumber: 4,
    title: 'Molaridade e Número de Mols',
    expression: 'M = n / V   e   n = m / Mₘ',
    variables: [
      { symbol: 'M', meaning: 'Concentração em quantidade de matéria (molaridade)', unit: 'mol/L' },
      { symbol: 'n', meaning: 'Número de mols do soluto', unit: 'mol' },
      { symbol: 'V', meaning: 'Volume da solução', unit: 'L' },
      { symbol: 'Mₘ', meaning: 'Massa molar', unit: 'g/mol' },
    ],
    whenToUse: 'Em preparo de soluções laboratoriais, titulações e reações em meio aquoso.',
    solvedExample: {
      statement: 'Qual a molaridade de 4,0 g de NaOH (Mₘ = 40 g/mol) em 500 mL de solução?',
      steps: [
        '1) n = m / Mₘ = 4,0 / 40 = 0,10 mol.',
        '2) V = 500 mL = 0,50 L.',
        '3) M = 0,10 mol / 0,50 L = 0,20 mol/L.',
      ],
      result: '0,20 mol/L',
    },
    commonMistakes: [
      'Esquecer de converter mL para Litros.',
      'Somar massas atômicas erradas para obter Mₘ.',
    ],
    quickQuestion: {
      prompt: 'Quantos mols de H₂SO₄ (Mₘ = 98 g/mol) existem em 196 g do ácido?',
      options: ['0,5 mol', '1,0 mol', '2,0 mols', '4,0 mols'],
      correctIndex: 2,
      explanation: 'n = 196 / 98 = 2,0 mols.',
    },
    pdfReference: 'PDF p. 100',
  },
  {
    id: 'form-q-diluicao',
    discipline: 'quimica',
    stageNumber: 4,
    title: 'Equação da Diluição',
    expression: 'C₁ · V₁ = C₂ · V₂   (ou M₁ · V₁ = M₂ · V₂)',
    variables: [
      { symbol: 'C₁, M₁', meaning: 'Concentração inicial', unit: 'g/L ou mol/L' },
      { symbol: 'V₁', meaning: 'Volume inicial da solução', unit: 'L ou mL' },
      { symbol: 'C₂, M₂', meaning: 'Concentração final após diluir', unit: 'g/L ou mol/L' },
      { symbol: 'V₂', meaning: 'Volume FINAL total (V₁ + V_solvente)', unit: 'mesma de V₁' },
    ],
    whenToUse: 'Sempre que se adiciona apenas solvente puro (água) a uma solução já pronta.',
    solvedExample: {
      statement: 'A 100 mL de solução 2,0 mol/L adicionam-se 300 mL de água. Qual a molaridade final?',
      steps: [
        '1) Volume final V₂ = 100 + 300 = 400 mL.',
        '2) M₁·V₁ = M₂·V₂ → 2,0 × 100 = M₂ × 400.',
        '3) M₂ = 200 / 400 = 0,50 mol/L.',
      ],
      result: '0,50 mol/L',
    },
    commonMistakes: [
      'Colocar no lugar de V₂ apenas o volume de água adicionada (300 mL) em vez do volume total (400 mL).',
    ],
    quickQuestion: {
      prompt: 'Se 200 mL de solução 1,5 mol/L forem diluídos com água até completar 600 mL, a nova molaridade será:',
      options: ['0,5 mol/L', '0,75 mol/L', '1,0 mol/L', '4,5 mol/L'],
      correctIndex: 0,
      explanation: 'M₂ = (1,5 × 200) / 600 = 300 / 600 = 0,5 mol/L.',
    },
    pdfReference: 'PDF p. 99',
  },
  {
    id: 'form-q-clapeyron',
    discipline: 'quimica',
    stageNumber: 6,
    title: 'Equação dos Gases Ideais (Clapeyron)',
    expression: 'P · V = n · R · T',
    variables: [
      { symbol: 'P', meaning: 'Pressão absoluta do gás', unit: 'Pa (SI) ou atm' },
      { symbol: 'V', meaning: 'Volume do recipiente', unit: 'm³ (SI) ou L' },
      { symbol: 'n', meaning: 'Número de mols do gás', unit: 'mol' },
      { symbol: 'R', meaning: 'Constante universal dos gases', unit: '8,314 J/(mol·K) ou 0,082 atm·L/(mol·K)' },
      { symbol: 'T', meaning: 'Temperatura absoluta', unit: 'K (T_K = T_°C + 273,15)' },
    ],
    whenToUse: 'Para relacionar pressão, volume, temperatura e quantidade de mols de um gás em um dado estado.',
    solvedExample: {
      statement: 'Qual o volume ocupado por 2 mols de gás ideal a 1 atm e 27 °C (R = 0,082 atm·L/(mol·K))?',
      steps: [
        '1) T = 27 + 273 = 300 K.',
        '2) V = (n · R · T) / P = (2 × 0,082 × 300) / 1 = 49,2 L.',
      ],
      result: '49,2 L',
    },
    commonMistakes: [
      'Usar temperatura em °C diretamente na equação.',
      'Usar R = 8,314 com volume em Litros e pressão em atm (incompatibilidade de unidades!).',
    ],
    quickQuestion: {
      prompt: 'Num recipiente rígido (volume constante) com n constante, se a temperatura absoluta T dobra (em Kelvin), a pressão P:',
      options: ['Cai pela metade', 'Permanece igual', 'Dobra', 'Quadruplica'],
      correctIndex: 2,
      explanation: 'Com V e n constantes, P é diretamente proporcional a T (Lei de Gay-Lussac).',
    },
    pdfReference: 'PDF p. 51 e 93',
  },

  // FÍSICA
  {
    id: 'form-f-velocidade',
    discipline: 'fisica',
    stageNumber: 2,
    title: 'Cinemática: MU e MUV (Torricelli)',
    expression: 'v = v₀ + a·t   |   Δx = v₀·t + ½·a·t²   |   v² = v₀² + 2·a·Δx',
    variables: [
      { symbol: 'Δx', meaning: 'Deslocamento', unit: 'm' },
      { symbol: 'v₀, v', meaning: 'Velocidade inicial e final', unit: 'm/s' },
      { symbol: 'a', meaning: 'Aceleração constante', unit: 'm/s²' },
      { symbol: 't', meaning: 'Intervalo de tempo', unit: 's' },
    ],
    whenToUse: 'Para calcular deslocamento, tempo, velocidade ou aceleração em movimentos com aceleração constante; use Torricelli quando o tempo não é dado.',
    solvedExample: {
      statement: 'Um corpo parte do repouso com a = 3 m/s² durante 4 s. Qual a velocidade final e a distância percorrida?',
      steps: [
        '1) v = v₀ + a·t = 0 + 3 × 4 = 12 m/s.',
        '2) Δx = v₀·t + ½·a·t² = 0 + 0,5 × 3 × 4² = 1,5 × 16 = 24 m.',
      ],
      result: 'v = 12 m/s e Δx = 24 m',
    },
    commonMistakes: [
      'Esquecer de converter km/h para m/s (dividindo por 3,6).',
      'Esquecer do expoente 2 no tempo t² em Δx = v₀t + ½at².',
    ],
    quickQuestion: {
      prompt: 'Um móvel a 72 km/h (20 m/s) desacelera uniformemente a -5 m/s² até parar. Quanto percorre até parar?',
      options: ['20 m', '40 m', '80 m', '100 m'],
      correctIndex: 1,
      explanation: 'Por Torricelli: 0 = 20² + 2·(-5)·Δx → 10·Δx = 400 → Δx = 40 m.',
    },
    pdfReference: 'PDF p. 61',
  },
  {
    id: 'form-f-newton',
    discipline: 'fisica',
    stageNumber: 3,
    title: '2ª Lei de Newton e Força de Atrito',
    expression: 'F_R = m · a   |   P = m · g   |   F_at = μ · N',
    variables: [
      { symbol: 'F_R', meaning: 'Força resultante no corpo', unit: 'N (kg·m/s²)' },
      { symbol: 'm', meaning: 'Massa do corpo', unit: 'kg' },
      { symbol: 'a', meaning: 'Aceleração adquirida', unit: 'm/s²' },
      { symbol: 'μ', meaning: 'Coeficiente de atrito', unit: 'adimensional' },
      { symbol: 'N', meaning: 'Força Normal de contato', unit: 'N' },
    ],
    whenToUse: 'Sempre que forças causam aceleração ou quando há atrito entre superfícies.',
    solvedExample: {
      statement: 'Uma força resultante de 120 N atua sobre um equipamento de 30 kg. Qual sua aceleração?',
      steps: ['1) a = F_R / m = 120 N / 30 kg = 4,0 m/s².'],
      result: '4,0 m/s²',
    },
    commonMistakes: [
      'Substituir a massa em gramas em vez de quilogramas.',
      'Usar apenas uma força aplicada em vez da força RESULTANTE (descontando o atrito).',
    ],
    quickQuestion: {
      prompt: 'Se um corpo de 5 kg move-se com velocidade constante de 10 m/s em linha reta horizontal, qual a força resultante sobre ele?',
      options: ['50 N', '10 N', '5 N', '0 N'],
      correctIndex: 3,
      explanation: 'Velocidade constante em linha reta significa aceleração nula (a = 0). Logo F_R = m·0 = 0 N (1ª Lei de Newton).',
    },
    pdfReference: 'PDF p. 62',
  },
  {
    id: 'form-f-energia',
    discipline: 'fisica',
    stageNumber: 4,
    title: 'Energia Mecânica e Trabalho',
    expression: 'E_m = ½·m·v² + m·g·h   |   W = F·d·cosθ',
    variables: [
      { symbol: 'E_m', meaning: 'Energia mecânica total', unit: 'J (Joule)' },
      { symbol: 'v', meaning: 'Velocidade', unit: 'm/s' },
      { symbol: 'h', meaning: 'Altura em relação ao referencial', unit: 'm' },
      { symbol: 'W', meaning: 'Trabalho mecânico', unit: 'J' },
    ],
    whenToUse: 'Para relacionar alturas e velocidades sem precisar calcular tempo ou aceleração passo a passo (em sistemas sem atrito).',
    solvedExample: {
      statement: 'Um objeto de 4 kg cai de 20 m de altura do repouso (g = 10 m/s²). Qual sua energia cinética ao tocar o solo?',
      steps: [
        '1) No topo, toda energia é potencial: E_pi = m·g·h = 4 × 10 × 20 = 800 J.',
        '2) Na base (h = 0), sem perdas, toda vira cinética: E_cf = 800 J.',
      ],
      result: '800 J (v = 20 m/s)',
    },
    commonMistakes: [
      'Esquecer de elevar a velocidade ao quadrado em E_c = ½mv².',
      'Usar cosθ com ângulo errado em W = F·d·cosθ.',
    ],
    quickQuestion: {
      prompt: 'Qual a energia cinética de um corpo de 2 kg movendo-se a 6 m/s?',
      options: ['6 J', '12 J', '36 J', '72 J'],
      correctIndex: 2,
      explanation: 'E_c = ½ · 2 · 6² = 1 · 36 = 36 J.',
    },
    pdfReference: 'PDF p. 63',
  },
  {
    id: 'form-f-hidrostatica',
    discipline: 'fisica',
    stageNumber: 5,
    title: 'Pressão Hidrostática e Pascal',
    expression: 'p_hid = ρ · g · h   |   F₁ / A₁ = F₂ / A₂',
    variables: [
      { symbol: 'p_hid', meaning: 'Pressão hidrostática (manométrica da coluna)', unit: 'Pa' },
      { symbol: 'ρ', meaning: 'Massa específica do fluido', unit: 'kg/m³' },
      { symbol: 'g', meaning: 'Aceleração da gravidade', unit: 'm/s²' },
      { symbol: 'h', meaning: 'Profundidade vertical', unit: 'm' },
    ],
    whenToUse: 'Para calcular pressão no fundo de tanques, leitura de manômetros e multiplicação de força em prensas hidráulicas.',
    solvedExample: {
      statement: 'Calcule a pressão hidrostática a 5 m de profundidade em água (ρ = 1.000 kg/m³, g = 10 m/s²).',
      steps: ['1) p = 1.000 × 10 × 5 = 50.000 Pa = 50 kPa = 0,5 bar.'],
      result: '50 kPa (0,5 bar)',
    },
    commonMistakes: [
      'Usar ρ em g/cm³ (ex.: 1) quando g e h estão no SI (m/s² e m) — precisa estar em kg/m³ (1.000)!',
    ],
    quickQuestion: {
      prompt: 'Em uma prensa hidráulica, se o pistão maior tem área 10 vezes maior que o menor, a força obtida no pistão maior será:',
      options: ['10 vezes menor', 'Igual', '10 vezes maior', '100 vezes maior'],
      correctIndex: 2,
      explanation: 'Pelo Princípio de Pascal (F₂/A₂ = F₁/A₁), F₂ = F₁ · (A₂/A₁) = 10 · F₁.',
    },
    pdfReference: 'PDF p. 65',
  },
  {
    id: 'form-f-escoamento',
    discipline: 'fisica',
    stageNumber: 5,
    title: 'Vazão, Continuidade, Reynolds e Perda de Carga',
    expression: 'Q = V/Δt = A·v   |   ṁ = ρ·Q   |   A₁·v₁ = A₂·v₂   |   Re = ρ·v·D / μ   |   h_f = f·(L/D)·(v²/2g)',
    variables: [
      { symbol: 'Q', meaning: 'Vazão volumétrica', unit: 'm³/s (SI) ou L/s, m³/h' },
      { symbol: 'ṁ', meaning: 'Vazão mássica', unit: 'kg/s' },
      { symbol: 'A, v', meaning: 'Área da seção transversal e velocidade média', unit: 'm² e m/s' },
      { symbol: 'Re', meaning: 'Número de Reynolds (< 2.000 laminar; > 4.000 turbulento)', unit: 'adimensional' },
      { symbol: 'h_f', meaning: 'Perda de carga distribuída (Darcy-Weisbach — noção estrutural)', unit: 'm (coluna de fluido)' },
    ],
    whenToUse:
      'Para calcular vazões em dutos e tubulações, prever aumento de velocidade em reduções de diâmetro, identificar regime de escoamento e avaliar como velocidade/diâmetro afetam a perda de carga.',
    solvedExample: {
      statement: 'Um oleoduto de área A₁ = 0,10 m² transporta óleo a v₁ = 2,0 m/s e reduz para A₂ = 0,05 m². Calcule a vazão Q e a velocidade v₂.',
      steps: [
        '1) Vazão volumétrica inicial: Q = A₁ · v₁ = 0,10 m² × 2,0 m/s = 0,20 m³/s (200 L/s).',
        '2) Pela continuidade (fluido incompressível): A₁·v₁ = A₂·v₂ → 0,20 = 0,05 · v₂.',
        '3) Isolando v₂: v₂ = 0,20 / 0,05 = 4,0 m/s (metade da área → dobro da velocidade).',
      ],
      result: 'Q = 0,20 m³/s (200 L/s) e v₂ = 4,0 m/s',
    },
    commonMistakes: [
      'Confundir redução de DIÂMETRO pela metade (área cai 4× → v quadruplica) com redução de ÁREA pela metade (v dobra).',
      'Tratar Darcy-Weisbach como cálculo pesado de hidráulica universitária quando a prova cobra principalmente a interpretação proporcional (h_f cresce com L e v² e cai fortemente quando D aumenta).',
    ],
    quickQuestion: {
      prompt: 'Num duto incompressível em regime permanente, se o diâmetro interno cai pela metade (D₂ = D₁/2), a velocidade média v₂:',
      options: ['Cai pela metade', 'Dobra', 'Quadruplica (4·v₁)', 'Permanece igual'],
      correctIndex: 2,
      explanation: 'Como A = π·D²/4, dividir D por 2 divide a área A por 4. Pela continuidade (A·v = cte), v quadruplica.',
    },
    pdfReference: 'PDF p. 64, 66 e 67',
  },
  {
    id: 'form-f-calor',
    discipline: 'fisica',
    stageNumber: 6,
    title: 'Calor Sensível, Latente e Escalas',
    expression: 'Q = m · c · ΔT   |   Q = m · L   |   T(K) = T(°C) + 273,15',
    variables: [
      { symbol: 'Q', meaning: 'Quantidade de calor trocada', unit: 'J ou cal' },
      { symbol: 'c', meaning: 'Calor específico', unit: 'J/(kg·K) ou cal/(g·°C)' },
      { symbol: 'ΔT', meaning: 'Variação de temperatura (T_f - T_i)', unit: '°C ou K' },
      { symbol: 'L', meaning: 'Calor latente de mudança de fase', unit: 'J/kg ou cal/g' },
    ],
    whenToUse: 'Use Q = mcΔT quando há variação de temperatura sem mudar de estado; use Q = mL durante mudança de fase a temperatura constante.',
    solvedExample: {
      statement: 'Quantas calorias aquecem 200 g de água (c = 1 cal/g·°C) de 20 °C até 70 °C?',
      steps: ['1) ΔT = 70 - 20 = 50 °C. Q = 200 × 1 × 50 = 10.000 cal = 10 kcal.'],
      result: '10.000 cal (10 kcal)',
    },
    commonMistakes: [
      'Misturar massa em kg com calor específico em cal/(g·°C).',
    ],
    quickQuestion: {
      prompt: 'Se a temperatura de um trocador de calor sobe de 40 °C para 90 °C, qual foi a variação ΔT em Kelvin?',
      options: ['50 K', '323 K', '130 K', '223 K'],
      correctIndex: 0,
      explanation: 'Variações de temperatura em °C e K são numericamente idênticas: ΔT = 90 - 40 = 50 °C = 50 K.',
    },
    pdfReference: 'PDF p. 51 e 69',
  },
  {
    id: 'form-f-termodinamica',
    discipline: 'fisica',
    stageNumber: 7,
    title: '1ª Lei da Termodinâmica e Rendimento',
    expression: 'ΔU = Q - W   |   η = W / Q_h = 1 - Q_c / Q_h   |   η_Carnot = 1 - T_c / T_h',
    variables: [
      { symbol: 'ΔU', meaning: 'Variação da energia interna', unit: 'J' },
      { symbol: 'Q, Q_h, Q_c', meaning: 'Calor recebido / rejeitado', unit: 'J' },
      { symbol: 'W', meaning: 'Trabalho realizado', unit: 'J' },
      { symbol: 'η', meaning: 'Rendimento da máquina térmica', unit: 'adimensional (0 a 1)' },
    ],
    whenToUse: 'Em balanços energéticos de sistemas térmicos fechados e análise de eficiência de turbinas e motores.',
    solvedExample: {
      statement: 'Uma máquina recebe 1.000 J da fonte quente e rejeita 650 J para a fonte fria. Qual seu trabalho útil e rendimento?',
      steps: [
        '1) W = Q_h - Q_c = 1.000 - 650 = 350 J.',
        '2) η = W / Q_h = 350 / 1.000 = 0,35 = 35%.',
      ],
      result: 'W = 350 J e η = 35%',
    },
    commonMistakes: [
      'Calcular η_Carnot com temperaturas em °C em vez de Kelvin (K).',
    ],
    quickQuestion: {
      prompt: 'Qual o rendimento máximo teórico (Carnot) entre 527 °C (800 K) e 127 °C (400 K)?',
      options: ['25%', '50%', '76%', '100%'],
      correctIndex: 1,
      explanation: 'η_Carnot = 1 - T_c/T_h = 1 - 400/800 = 0,50 = 50%.',
    },
    pdfReference: 'PDF p. 72, 78 e 79',
  },
  {
    id: 'form-f-ohm',
    discipline: 'fisica',
    stageNumber: 8,
    title: 'Lei de Ohm, Potência e Energia Elétrica',
    expression: 'V = R · I   |   P = V · I = R · I² = V² / R   |   E = P · t',
    variables: [
      { symbol: 'V', meaning: 'Tensão elétrica (ddp)', unit: 'V (volt)' },
      { symbol: 'R', meaning: 'Resistência elétrica', unit: 'Ω (ohm)' },
      { symbol: 'I', meaning: 'Corrente elétrica', unit: 'A (ampere)' },
      { symbol: 'P', meaning: 'Potência elétrica', unit: 'W (watt)' },
    ],
    whenToUse: 'Para dimensionar correntes em circuitos, malhas de instrumentação e consumo de motores elétricos.',
    solvedExample: {
      statement: 'Um transmissor industrial de 250 Ω é percorrido por uma corrente de 20 mA (0,02 A). Qual a queda de tensão?',
      steps: ['1) V = R · I = 250 Ω × 0,02 A = 5,0 V.'],
      result: '5,0 V',
    },
    commonMistakes: [
      'Usar miliamperes (mA) sem dividir por 1.000 para amperes (A).',
    ],
    quickQuestion: {
      prompt: 'Um resistor de 10 Ω é ligado a uma bateria de 20 V. Qual a potência dissipada?',
      options: ['2 W', '20 W', '40 W', '200 W'],
      correctIndex: 2,
      explanation: 'I = 20 / 10 = 2 A; P = V·I = 20 × 2 = 40 W (ou V²/R = 400/10 = 40 W).',
    },
    pdfReference: 'PDF p. 114 e 117',
  },
  {
    id: 'form-f-ondas',
    discipline: 'fisica',
    stageNumber: 9,
    title: 'Equação Fundamental das Ondas',
    expression: 'v = λ · f   |   f = 1 / T',
    variables: [
      { symbol: 'v (ou c)', meaning: 'Velocidade da onda (no vácuo c ≈ 3×10⁸ m/s)', unit: 'm/s' },
      { symbol: 'λ', meaning: 'Comprimento de onda', unit: 'm' },
      { symbol: 'f', meaning: 'Frequência', unit: 'Hz (s⁻¹)' },
      { symbol: 'T', meaning: 'Período', unit: 's' },
    ],
    whenToUse: 'Para relacionar frequência, período e comprimento de onda em ondas eletromagnéticas (radar, rádio, termografia, raios X).',
    solvedExample: {
      statement: 'Uma estação de rádio transmite a 100 MHz (10⁸ Hz). Qual o comprimento de onda no vácuo/ar?',
      steps: ['1) λ = c / f = (3,0 × 10⁸ m/s) / (1,0 × 10⁸ Hz) = 3,0 m.'],
      result: '3,0 m',
    },
    commonMistakes: [
      'Confundir Mega (M = 10⁶) com mili (m = 10⁻³) ou Giga (G = 10⁹).',
    ],
    quickQuestion: {
      prompt: 'Se uma onda eletromagnética no vácuo passa a ter o dobro da frequência, seu comprimento de onda:',
      options: ['Dobra', 'Cai pela metade', 'Permanece igual', 'Quadruplica'],
      correctIndex: 1,
      explanation: 'Como c = λ·f é constante no vácuo, dobrar f faz λ cair pela metade.',
    },
    pdfReference: 'PDF p. 54 e 116',
  },
];
