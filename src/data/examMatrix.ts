import { BridgeLesson, Discipline, ExamClassificationOrigin, PriorityLevel } from '../types';

export interface ExamTrackInfo {
  id: 'operacao' | 'dutos';
  title: string;
  shortTitle: string;
  board: 'Cebraspe' | 'Cesgranrio';
  editalTitle: string;
  editalUrl: string;
  summary: string;
  coreBullets: string[];
}

export const EXAM_TRACKS: Record<'operacao' | 'dutos', ExamTrackInfo> = {
  operacao: {
    id: 'operacao',
    title: 'Petrobras — PSP 2023.2 — Ênfase 8: Operação',
    shortTitle: 'Petrobras Operação (2023.2)',
    board: 'Cebraspe',
    editalTitle: 'Edital nº 1 — PSP RH 2023.2 (Petrobras)',
    editalUrl:
      'https://petrobras.com.br/documents/d/f3a44542-113e-11ee-be56-0242ac120002/edital_abertura_psp_2023-2',
    summary:
      'Abrange Química aplicada e Física básica com forte integração a Operações Unitárias, Equipamentos de Processo (bombas, permutadores, tubulações e válvulas), Instrumentação/Controle e SMS.',
    coreBullets: [
      'Química: ácidos, bases, sais, óxidos, oxirredução, estequiometria, soluções/dispersões, equilíbrio químico, termoquímica e gases.',
      'Física: leis de Newton, estática/cinemática/dinâmica, conservação da energia, hidrostática e mecânica dos fluidos, termodinâmica, máquinas térmicas, eletricidade e eletromagnetismo.',
      'Industrial/Processo: instrumentação e metrologia, transmissores pneumáticos e eletrônicos, controle de processo, operações unitárias, bombas centrífugas e alternativas, permutadores casco e tubo, tubulações, válvulas, acessórios e SMS.',
    ],
  },
  dutos: {
    id: 'dutos',
    title: 'Transpetro — PSP 2026.3 — Ênfase 4: Dutos e Terminais',
    shortTitle: 'Transpetro Dutos e Terminais (2026.3)',
    board: 'Cesgranrio',
    editalTitle: 'Edital nº 03 — PSP/TERRA/Nível Médio 2026.3 (Transpetro)',
    editalUrl:
      'https://transpetro.com.br/lumis/portal/file/fileDownload.jsp?fileId=4028908C9E22CAA601A1D65B7A37649E',
    summary:
      'Ênfase fortemente centrada em Metrologia, Sistema Internacional, Instrumentação/Simbologia, Transmissores, Malhas de Controle, Válvulas de Controle, SIS, Mecânica Geral, Mecânica dos Fluidos em Dutos, Transmissão de Calor e Máquinas Térmicas.',
    coreBullets: [
      'Instrumentação e Controle: metrologia, transmissores (pneumáticos, analógicos, digitais e inteligentes), malha aberta/fechada, elementos finais e válvulas (pneumáticas, hidráulicas, motorizadas), terminologia/simbologia e SIS.',
      'Medição e SI: Sistema Internacional e medição de pressão, temperatura, nível, vazão, massa e densidade.',
      'Física Aplicada: mecânica geral (estática, cinemática, dinâmica), conservação da energia mecânica, mecânica dos fluidos (propriedades, hidrostática, escoamento em dutos e perda de carga), transmissão de calor e máquinas térmicas.',
    ],
  },
};

export interface ExamMatrixRow {
  id: string;
  area: Discipline | 'ponte' | 'edital-futuro';
  stageNumber?: number;
  topic: string;
  description: string;
  priorityOperacao: PriorityLevel;
  originOperacao: ExamClassificationOrigin;
  noteOperacao: string;
  priorityDutos: PriorityLevel;
  originDutos: ExamClassificationOrigin;
  noteDutos: string;
}

export const EXAM_MATRIX_ROWS: ExamMatrixRow[] = [
  {
    id: 'mx-m1-m5',
    area: 'matematica',
    stageNumber: 1,
    topic: 'Matemática Básica (M1–M5): Operações, Potências, Regra de 3, Conversões SI e Equações',
    description:
      'Base instrumental indispensável para interpretar fórmulas, converter unidades de dutos/laboratório e isolar variáveis em Física e Química.',
    priorityOperacao: 'essencial',
    originOperacao: 'pré-requisito matemático/físico/químico',
    noteOperacao: 'Pré-requisito direto para estequiometria, concentrações, leis dos gases, mecânica e termodinâmica.',
    priorityDutos: 'essencial',
    originDutos: 'pré-requisito matemático/físico/químico',
    noteDutos: 'Pré-requisito direto para SI, conversões de pressão/vazão, continuidade em dutos e balanços térmicos.',
  },
  {
    id: 'mx-math-edital',
    area: 'edital-futuro',
    topic: 'Próxima etapa: Matemática do edital (Conhecimentos Gerais)',
    description:
      'Conjuntos numéricos, funções, análise combinatória, probabilidade, estatística, matemática financeira e geometria (além do nivelamento M1–M5).',
    priorityOperacao: 'importante',
    originOperacao: 'aplicação complementar',
    noteOperacao: 'Consulte o edital vigente de Operação para verificar a composição exata de conhecimentos básicos.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Previsto em Conhecimentos Gerais do PSP 2026.3; não coberto integralmente apenas pelo nivelamento M1–M5.',
  },
  {
    id: 'mx-q1',
    area: 'quimica',
    stageNumber: 1,
    topic: 'Química E1 — Matéria, estados físicos, misturas e densidade',
    description: 'Propriedades específicas (densidade ρ = m/V), mudanças de estado e separação de misturas.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Base direta para operações unitárias de separação, decantação e destilação.',
    priorityDutos: 'importante',
    originDutos: 'pré-requisito matemático/físico/químico',
    noteDutos: 'Química geral não é exigida isoladamente, mas densidade e mudanças de estado sustentam a medição e fluidos.',
  },
  {
    id: 'mx-q2-q3',
    area: 'quimica',
    stageNumber: 2,
    topic: 'Química E2–E3 — Átomos, Tabela Periódica e Ligações Químicas',
    description: 'Estrutura atômica funcional, cátions/ânions, ligações iônica, covalente e metálica.',
    priorityOperacao: 'importante',
    originOperacao: 'pré-requisito matemático/físico/químico',
    noteOperacao: 'Estude em nível funcional para compreender soluções, ácidos/bases e redox; evite aprofundamento excessivo.',
    priorityDutos: 'complementar',
    originDutos: 'aplicação complementar',
    noteDutos: 'Apoio conceitual sobre metais/corrosão e hidrocarbonetos; não aparece como tópico direto da ênfase.',
  },
  {
    id: 'mx-q4',
    area: 'quimica',
    stageNumber: 4,
    topic: 'Química E4 — Ácidos, bases, sais, óxidos, soluções e dispersões',
    description: 'Funções inorgânicas, escala de pH, solubilidade, concentração g/L, molaridade e diluição.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Cobrança explícita no programa específico de Operação (Cebraspe).',
    priorityDutos: 'complementar',
    originDutos: 'aplicação complementar',
    noteDutos: 'Contexto industrial útil para efluentes e emulsões, mas não consta como item específico de Dutos e Terminais.',
  },
  {
    id: 'mx-q5-q6',
    area: 'quimica',
    stageNumber: 6,
    topic: 'Química E5–E6 — Reações, balanceamento, estequiometria e gases',
    description: 'Lavoisier, mol, massa molar, reagente limitante, pureza/rendimento e equação PV = nRT.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Cálculos estequiométricos, transformações químicas e estudo dos gases previstos no edital.',
    priorityDutos: 'complementar',
    originDutos: 'aplicação complementar',
    noteDutos: 'Estudo dos gases apoia a compreensão térmica, mas estequiometria química é específica de Operação.',
  },
  {
    id: 'mx-q7',
    area: 'quimica',
    stageNumber: 7,
    topic: 'Química E7 — Termoquímica, oxirredução (NOX) e equilíbrio químico',
    description: 'Entalpia (ΔH), reações redox, corrosão e princípio de Le Chatelier.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Oxirredução, termoquímica e condições de equilíbrio estão expressos no programa de Operação.',
    priorityDutos: 'complementar',
    originDutos: 'aplicação complementar',
    noteDutos: 'Noção de oxidação ajuda no contexto de corrosão de dutos, sem exigência de equilíbrio químico no programa.',
  },
  {
    id: 'mx-q8',
    area: 'quimica',
    stageNumber: 8,
    topic: 'Química E8 — Hidrocarbonetos, polímeros e refino de petróleo',
    description: 'Séries de hidrocarbonetos, polímeros e operações de destilação/craqueamento.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Ligado diretamente às aplicações industriais e processos de refino na área de Operação.',
    priorityDutos: 'importante',
    originDutos: 'aplicação complementar',
    noteDutos: 'Contextualiza os derivados movimentados em terminais e oleodutos (GLP, nafta, diesel, QAV).',
  },
  {
    id: 'mx-f1',
    area: 'fisica',
    stageNumber: 1,
    topic: 'Física E1 — Grandezas físicas, SI, conversões e vetores',
    description: 'Unidades do SI, prefixos (M, k, m, μ), análise dimensional e grandezas escalares/vetoriais.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Base para metrologia e cálculos físicos do edital.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Sistema Internacional de Unidades e medição de grandezas estão explicitamente no edital 2026.3.',
  },
  {
    id: 'mx-f2-f4',
    area: 'fisica',
    stageNumber: 3,
    topic: 'Física E2–E4 — Cinemática, Dinâmica, Estática e Energia Mecânica',
    description: 'MU/MUV e gráficos, Leis de Newton, torque/equilíbrio, trabalho, potência e conservação de energia.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Leis de Newton, estática, cinemática, dinâmica e conservação da energia mecânica previstos no edital.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Mecânica geral (estática, cinemática, dinâmica) e conservação da energia mecânica previstos no edital.',
  },
  {
    id: 'mx-f5',
    area: 'fisica',
    stageNumber: 5,
    topic: 'Física E5 — Fluidos: propriedades, hidrostática, vazão, continuidade, Reynolds e perda de carga',
    description: 'ρ, γ, μ, p = ρgh, Pascal, Q = A·v, ṁ = ρ·Q, Re e perda de carga distribuída/localizada.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Hidrostática e mecânica dos fluidos dão suporte direto a bombas e tubulações.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Núcleo central da ênfase: propriedades, hidrostática, escoamento em dutos e perda de carga.',
  },
  {
    id: 'mx-f6-f7',
    area: 'fisica',
    stageNumber: 6,
    topic: 'Física E6–E7 — Transmissão de calor, Termodinâmica e Máquinas Térmicas',
    description: 'Escalas térmicas, condução/convecção/radiação, 1ª e 2ª Leis, Carnot e rendimento.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Termodinâmica básica, processos térmicos e máquinas térmicas no programa oficial.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Transmissão de calor (condução, convecção, radiação) e máquinas térmicas explícitos no edital.',
  },
  {
    id: 'mx-f8-f9',
    area: 'fisica',
    stageNumber: 8,
    topic: 'Física E8–E9 — Eletricidade, Eletromagnetismo e Radiações Eletromagnéticas',
    description: 'Eletrostática, Lei de Ohm, circuitos, Faraday/eletrônica básica e espectro EM (radar/termografia).',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Natureza elétrica, eletrostática, cargas em movimento, eletromagnetismo e noções de eletrônica no edital.',
    priorityDutos: 'importante',
    originDutos: 'pré-requisito matemático/físico/químico',
    noteDutos: 'Sustenta transmissores 4–20 mA, medidores eletromagnéticos e radares; aprofundamento teórico é complementar.',
  },
  {
    id: 'mx-equip-operacao',
    area: 'ponte',
    topic: 'Equipamentos de Processo e Operações Unitárias (Bombas, Permutadores, SMS)',
    description: 'Bombas centrífugas e alternativas, permutadores casco e tubo, operações unitárias e SMS.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Expressamente cobrado no programa específico da Ênfase 8 — Operação (Percurso A).',
    priorityDutos: 'complementar',
    originDutos: 'aplicação complementar',
    noteDutos: 'Aplicação industrial útil em terminais, mas sem equiparação automática como exigência direta do edital 2026.3.',
  },
  {
    id: 'mx-instrum-dutos',
    area: 'ponte',
    topic: 'Instrumentação, Simbologia, Medição de Variáveis, Malhas e SIS',
    description: 'Metrologia, P/T/Nível/Vazão/Massa/Densidade, transmissores pneumáticos/digitais, válvulas de controle e SIS.',
    priorityOperacao: 'essencial',
    originOperacao: 'edital Petrobras 2023.2 — Ênfase 8',
    noteOperacao: 'Instrumentação, metrologia, controle de processos e transmissores também fazem parte de Operação.',
    priorityDutos: 'essencial',
    originDutos: 'edital Transpetro 2026.3 — Ênfase 4',
    noteDutos: 'Bloco central do edital de Dutos e Terminais (Percurso B), incluindo SIS, válvulas motorizadas e simbologia.',
  },
];

export const UPCOMING_EDITAL_MATH_TOPICS = [
  {
    title: 'Conjuntos numéricos e operações avançadas',
    detail: 'Conjuntos naturais, inteiros, racionais e reais; intervalos e problemas de contagem.',
  },
  {
    title: 'Razão, proporção, regra de três composta e porcentagem',
    detail: 'Problemas contextualizados de banca com múltiplas variáveis proporcionais.',
  },
  {
    title: 'Funções e equações',
    detail: 'Função afim (1º grau), quadrática (2º grau), exponencial, logarítmica e sistemas lineares.',
  },
  {
    title: 'Análise combinatória, probabilidade e estatística',
    detail: 'Princípio multiplicativo, arranjos/combinações, probabilidade condicional, média, mediana e desvio padrão.',
  },
  {
    title: 'Matemática financeira e geometria',
    detail: 'Juros simples e compostos, descontos, áreas, volumes de sólidos (cilindros, esferas) e trigonometria.',
  },
];

export const BRIDGE_LESSONS: BridgeLesson[] = [
  // ================= PERCURSO A — OPERAÇÃO PETROBRAS =================
  {
    id: 'bridge-op-1',
    track: 'operacao',
    order: 1,
    title: 'Instrumentação básica',
    summary: 'Como sensores, transmissores e indicadores traduzem grandezas físicas (pressão, nível, vazão e temperatura) em sinais monitoráveis na sala de controle.',
    prerequisiteFoundations: ['Física E1 (SI)', 'Física E5 (Hidrostática)', 'Física E6 (Temperatura)', 'Matemática M4–M5'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Elemento primário (sensor) entra em contato com o processo (ex.: termopar, placa de orifício, tubo Bourdon).',
      'Transmissor converte a leitura primária em sinal padronizado (pneumático 3–15 psi ou eletrônico 4–20 mA).',
      'Indicadores locais permitem inspeção em campo; registradores e controladores atuam no painel/SDCD.',
    ],
    practicalExample:
      'Em um vaso separador, um transmissor de pressão diferencial na base mede p = ρ·g·h e envia um sinal de 4–20 mA proporcional ao nível de óleo.',
    quickCheck: {
      prompt: 'Qual componente tem a função específica de entrar em contato físico com a variável de processo para detectá-la inicialmente?',
      options: [
        'Elemento final de controle (válvula)',
        'Elemento primário (sensor)',
        'Atuador pneumático',
        'Válvula de bloqueio manual',
      ],
      correctIndex: 1,
      explanation: 'O elemento primário (sensor) detecta diretamente a grandeza física/química do processo antes da conversão pelo transmissor.',
    },
  },
  {
    id: 'bridge-op-2',
    track: 'operacao',
    order: 2,
    title: 'Metrologia',
    summary: 'Conceitos fundamentais de medição confiável: exatidão, precisão, erro sistemático/aleatório, faixa de medição (range/span) e calibração.',
    prerequisiteFoundations: ['Matemática M1–M2 (Decimais e Notação)', 'Matemática M4 (Unidades SI)'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Exatidão indica proximidade em relação ao valor verdadeiro de referência; Precisão indica repetibilidade/concordância entre medições repetidas.',
      'Range é o intervalo entre o valor mínimo (LRV) e máximo (URV) medido; Span é a amplitude (URV − LRV).',
      'Calibração compara o instrumento com um padrão rastreável para identificar desvios de zero e de span.',
    ],
    practicalExample:
      'Um manômetro calibrado de 20 bar a 120 bar possui LRV = 20 bar, URV = 120 bar e Span = 120 − 20 = 100 bar.',
    quickCheck: {
      prompt: 'Um termômetro marca sempre 82,1 °C, 82,0 °C e 82,1 °C para uma referência real de 80,0 °C. Esse instrumento é:',
      options: [
        'Exato, porém pouco preciso',
        'Preciso (alta repetibilidade), mas com baixa exatidão (erro sistemático de +2 °C)',
        'Nem preciso nem exato',
        'Isento de necessidade de calibração',
      ],
      correctIndex: 1,
      explanation: 'Leituras muito próximas entre si mostram alta precisão; o desvio consistente de +2 °C mostra erro sistemático (baixa exatidão).',
    },
  },
  {
    id: 'bridge-op-3',
    track: 'operacao',
    order: 3,
    title: 'Controle de processos',
    summary: 'Variável controlada, variável manipulada, setpoint e funcionamento básico da realimentação (feedback) para manter plantas estáveis.',
    prerequisiteFoundations: ['Matemática M3 (Proporção)', 'Matemática M5 (Equações)', 'Física E5/E6'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Variável Controlada (PV) é a grandeza que se deseja manter no valor desejado (Setpoint, SP).',
      'Erro de controle (e = SP − PV) alimenta o controlador (ex.: PID), que ajusta a Variável Manipulada (MV) via elemento final.',
      'Malha fechada mede a saída e corrige desvios automaticamente; malha aberta atua sem medir o efeito real da correção.',
    ],
    practicalExample:
      'Para controlar a temperatura (PV) de saída de um aquecedor em 150 °C (SP), o controlador ajusta a abertura da válvula de gás combustível (MV).',
    quickCheck: {
      prompt: 'Numa malha de controle de nível de um tanque que ajusta a vazão de saída por meio de uma válvula, o nível do tanque é a:',
      options: [
        'Variável manipulada (MV)',
        'Perturbação externa',
        'Variável controlada (PV)',
        'Fonte pneumática',
      ],
      correctIndex: 2,
      explanation: 'A grandeza que desejamos manter em um setpoint (nível) é a variável controlada (PV); a vazão ajustada pela válvula é a variável manipulada (MV).',
    },
  },
  {
    id: 'bridge-op-4',
    track: 'operacao',
    order: 4,
    title: 'Operações unitárias',
    summary: 'Etapas físicas de separação e transformação em refinarias e plantas de gás: destilação, absorção, decantação, filtração e troca térmica.',
    prerequisiteFoundations: ['Química E1 (Misturas e Separação)', 'Química E8 (Refino)', 'Física E5–E6'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Operações unitárias físicas não alteram a identidade química das substâncias — separam por densidade, tamanho de partícula ou volatilidade.',
      'Destilação atmosférica/a vácuo separa frações do petróleo pela diferença de ponto de ebulição.',
      'Dessalgação e decantação removem água e sais corrosivos do óleo cru antes dos fornos.',
    ],
    practicalExample:
      'Na torre atmosférica, frações mais leves (GLP e nafta) sobem para o topo mais frio, enquanto óleo diesel e resíduo condensam nas bandejas inferiores.',
    quickCheck: {
      prompt: 'Qual propriedade física principal permite que a torre de destilação separe nafta, querosene e óleo diesel?',
      options: [
        'Diferença de massa atômica dos metais',
        'Diferença nos pontos de ebulição das frações',
        'Diferença de condutividade elétrica',
        'Reação nuclear no fundo da torre',
      ],
      correctIndex: 1,
      explanation: 'A destilação fracionada baseia-se nas diferenças de volatilidade (ponto de ebulição) dos hidrocarbonetos.',
    },
  },
  {
    id: 'bridge-op-5',
    track: 'operacao',
    order: 5,
    title: 'Bombas centrífugas e alternativas',
    summary: 'Princípio de funcionamento, quando usar bombas centrífugas vs deslocamento positivo (alternativas) e fenômeno da cavitação.',
    prerequisiteFoundations: ['Física E4 (Energia e Potência)', 'Física E5 (Pressão, Vazão e Perda de Carga)'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Bomba centrífuga (turbobomba): impelidor giratório transfere energia cinética ao fluido, convertida em pressão na voluta; ideal para altas vazões e fluidos menos viscosos.',
      'Bomba alternativa (pistão/diafragma — deslocamento positivo): desloca volume fixo por ciclo; atinge altas pressões e lida bem com fluidos viscosos ou dosagem precisa.',
      'Cavitação ocorre quando a pressão na sucção cai abaixo da pressão de vapor do líquido, formando bolhas de vapor que implodem no rotor e danificam a bomba.',
    ],
    practicalExample:
      'Para dosar pequenas vazões de aditivo contra alta contrapressão na linha, escolhe-se bomba alternativa; para transferir grandes volumes de gasolina, bomba centrífuga.',
    quickCheck: {
      prompt: 'Qual cuidado operacional evita a cavitação na sucção de uma bomba centrífuga?',
      options: [
        'Fechar totalmente a válvula de sucção com a bomba ligada',
        'Garantir pressão de sucção (NPSH disponível) acima da pressão de vapor do fluido',
        'Aumentar ao máximo a temperatura do fluido na entrada até ferver',
        'Reduzir o diâmetro da tubulação de sucção ao mínimo possível',
      ],
      correctIndex: 1,
      explanation: 'Cavitação surge quando a pressão na sucção cai abaixo da pressão de vapor; manter pressão/NPSH suficiente e linha de sucção livre evita o fenômeno.',
    },
  },
  {
    id: 'bridge-op-6',
    track: 'operacao',
    order: 6,
    title: 'Permutadores de calor casco e tubo',
    summary: 'Troca térmica indireta entre dois fluidos sem mistura física, aplicações de condução/convecção e arranjos em contracorrente vs paralelo.',
    prerequisiteFoundations: ['Física E6 (Condução e Convecção)', 'Física E7 (1ª Lei)', 'Matemática M3'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Um fluido escoa por dentro do feixe de tubos e o outro pelo casco externo, trocando calor através da parede metálica por condução + convecção.',
      'Escoamento em contracorrente (sentidos opostos) aproveita melhor a diferença de temperatura ao longo do equipamento do que o paralelo.',
      'Incrustações (fouling) reduzem o coeficiente global de troca térmica e exigem limpeza periódica.',
    ],
    practicalExample:
      'O óleo cru frio entra nos tubos sendo pré-aquecido por correntes quentes que deixam a torre de destilação pelo casco, economizando combustível nos fornos.',
    quickCheck: {
      prompt: 'Por que o arranjo em contracorrente é geralmente preferido ao paralelo em permutadores casco e tubo?',
      options: [
        'Porque mistura fisicamente os dois fluidos dentro dos tubos',
        'Porque mantém diferença média de temperatura mais favorável e permite troca térmica mais eficiente',
        'Porque elimina a condução através da parede do tubo',
        'Porque impede o fluido de ganhar ou perder calor',
      ],
      correctIndex: 1,
      explanation: 'Em contracorrente, a diferença térmica distribui-se de forma mais uniforme ao longo do trocador, elevando a eficiência térmica.',
    },
  },
  {
    id: 'bridge-op-7',
    track: 'operacao',
    order: 7,
    title: 'Tubulações, válvulas e acessórios',
    summary: 'Funções das principais válvulas (gaveta, esfera, globo, retenção, segurança/alívio) e impacto de acessórios na perda de carga localizada.',
    prerequisiteFoundations: ['Física E5 (Escoamento e Perda de Carga)', 'Química E3/E7 (Materiais e Corrosão)'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Válvulas de bloqueio (gaveta, esfera): projetadas para trabalhar totalmente abertas ou fechadas.',
      'Válvula globo: excelente para regulagem/estrangulamento de vazão, mas gera maior perda de carga localizada.',
      'Válvula de retenção (check): impede fluxo reverso; PSV (válvula de segurança/alívio) protege contra sobrepressão.',
    ],
    practicalExample:
      'Na descarga de uma bomba centrífuga instala-se uma válvula de retenção para impedir que o fluido retorne e gire a bomba ao contrário quando desligada.',
    quickCheck: {
      prompt: 'Qual válvula tem como função impedir automaticamente o retorno (fluxo reverso) do fluido em uma tubulação?',
      options: ['Válvula de retenção', 'Válvula gaveta', 'Válvula agulha', 'Válvula borboleta manual'],
      correctIndex: 0,
      explanation: 'A válvula de retenção permite escoamento em apenas um sentido e fecha automaticamente se o fluxo tentar inverter.',
    },
  },
  {
    id: 'bridge-op-8',
    track: 'operacao',
    order: 8,
    title: 'Noções de mecânica dos fluidos',
    summary: 'Síntese operacional de propriedades dos fluidos, pressão hidrostática, vazão, continuidade e perda de carga em plantas de processo.',
    prerequisiteFoundations: ['Física E5 (Módulo completo de Fluidos)', 'Matemática M4–M5'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Conferir sempre compatibilidade de unidades (kg/m³, Pa/bar, m³/s vs L/s vs m³/h).',
      'Equação da continuidade (A₁·v₁ = A₂·v₂) relaciona alterações de seção com velocidade do escoamento.',
      'Perda de carga limita a vazão máxima de um sistema e define a energia que a bomba deve fornecer.',
    ],
    practicalExample:
      'Reduzir a viscosidade de um óleo combustível pesado via aquecimento diminui a perda de carga na linha e reduz a corrente elétrica consumida pelo motor da bomba.',
    quickCheck: {
      prompt: 'Se a massa específica de um líquido é 800 kg/m³ e a vazão volumétrica é 0,05 m³/s, a vazão mássica vale:',
      options: ['4 kg/s', '40 kg/s', '400 kg/s', '16.000 kg/s'],
      correctIndex: 1,
      explanation: 'ṁ = ρ · Q = 800 kg/m³ × 0,05 m³/s = 40 kg/s.',
    },
  },
  {
    id: 'bridge-op-9',
    track: 'operacao',
    order: 9,
    title: 'Transmissores pneumáticos e eletrônicos',
    summary: 'Comparação entre sinais padrão pneumáticos (3–15 psi) e eletrônicos (4–20 mA), conceito de zero vivo e imunidade em área classificada.',
    prerequisiteFoundations: ['Física E8 (Lei de Ohm V = R·I)', 'Matemática M3 (Regra de 3 linear)'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Padrão pneumático: 3 a 15 psi (0% a 100% da faixa), seguro intrinsecamente contra faíscas, porém mais lento em longas distâncias.',
      'Padrão eletrônico analógico: 4 a 20 mA (0% a 100%). O "zero vivo" em 4 mA permite distinguir 0% real de fio rompido (0 mA)!',
      'Num resistor de 250 Ω, 4–20 mA converte-se diretamente em 1–5 V pela Lei de Ohm.',
    ],
    practicalExample:
      'Um transmissor calibrado de 0 a 10 bar enviando 12 mA (50% entre 4 e 20 mA) indica exatamente 5,0 bar no processo.',
    quickCheck: {
      prompt: 'Por que o padrão eletrônico industrial usa 4–20 mA em vez de 0–20 mA?',
      options: [
        'Porque 4 mA representa o zero de processo e permite detectar falha/rompimento do cabo quando a corrente cai para 0 mA',
        'Porque resistores não suportam correntes abaixo de 4 mA',
        'Porque sinais em corrente alternada só existem acima de 4 mA',
        'Porque 20 mA equivale sempre a 220 V',
      ],
      correctIndex: 0,
      explanation: 'O zero vivo (4 mA) separa claramente uma leitura mínima válida (0% = 4 mA) de uma falha de alimentação ou cabo rompido (0 mA).',
    },
  },
  {
    id: 'bridge-op-10',
    track: 'operacao',
    order: 10,
    title: 'Segurança, meio ambiente e saúde (SMS)',
    summary: 'Integração da base científica com prevenção de incêndios/explosões, atmosferas inflamáveis, toxicidade (H₂S), EPIs e contenção ambiental.',
    prerequisiteFoundations: ['Química E4/E7/E8 (pH, Combustão, Hidrocarbonetos)', 'Física E8 (Eletricidade estática)'],
    originLabel: 'edital Petrobras 2023.2 — Ênfase 8',
    keyPoints: [
      'Triângulo/tetraedro do fogo: combustível + comburente (O₂) + fonte de ignição + reação em cadeia — aterramento evita faísca estática.',
      'Limites de explosividade (LIE/LSE) e detecção de gases tóxicos como H₂S (ácido sulfídrico) antes de entrar em espaços confinados.',
      'Contenção secundária (diques ao redor de tanques), tratamento de efluentes e uso correto de EPI/EPC.',
    ],
    practicalExample:
      'Antes de liberar manutenção a quente em um vaso que conteve hidrocarbonetos, realiza-se purga com gás inerte (N₂) e teste de explosividade para garantir ausência de atmosfera inflamável.',
    quickCheck: {
      prompt: 'Qual medida elétrica básica evita ignição por eletricidade estática durante transferência de combustíveis líquidos?',
      options: [
        'Aumentar a velocidade de bombeamento ao máximo',
        'Realizar aterramento e equipotencialização das tubulações, tanques e caminhões-tanque',
        'Desligar todos os detectores de gás',
        'Substituir aço por plástico não aterrado',
      ],
      correctIndex: 1,
      explanation: 'O aterramento e a equipotencialização drenam cargas acumuladas pelo atrito do escoamento, evitando centelhamento.',
    },
  },

  // ================= PERCURSO B — DUTOS E TERMINAIS TRANSPETRO =================
  {
    id: 'bridge-dt-1',
    track: 'dutos',
    order: 1,
    title: 'Metrologia e instrumentos de medição',
    summary: 'Fundamentos de metrologia aplicados a terminais e dutos: erro absoluto/relativo, exatidão, precisão, resolução e calibração.',
    prerequisiteFoundations: ['Matemática M1–M4 (Decimais, Notação, SI)', 'Física E1'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Sistema Internacional de Unidades (SI) e rastreabilidade metrológica em medições de custódia/transferência fiscal.',
      'Diferença entre exatidão (acerto ao valor verdadeiro), precisão (repetibilidade) e sensibilidade/resolução do instrumento.',
      'Identificação de faixa (range), amplitude (span) e ajuste de zero/multiplicação.',
    ],
    practicalExample:
      'Na medição fiscal de um lote transferido de um terminal para um navio, pequenos erros percentuais sistemáticos em vazão acumulam desvios expressivos de volume ao fim da operação.',
    quickCheck: {
      prompt: 'Um medidor configurado na faixa de 50 kPa a 250 kPa possui qual valor de Span (amplitude de medição)?',
      options: ['50 kPa', '150 kPa', '200 kPa', '300 kPa'],
      correctIndex: 2,
      explanation: 'Span = URV − LRV = 250 kPa − 50 kPa = 200 kPa.',
    },
  },
  {
    id: 'bridge-dt-2',
    track: 'dutos',
    order: 2,
    title: 'Terminologia e simbologia básica de instrumentação',
    summary: 'Leitura de tags segundo norma ISA-5.1: primeira letra (variável medida) e letras seguintes (função do instrumento), além de localização em campo/painel.',
    prerequisiteFoundations: ['Física E1 (Variáveis P, T, L, F)', 'Matemática M4'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Primeira letra identifica a variável: P (Pressão), T (Temperatura), L (Nível / Level), F (Vazão / Flow).',
      'Letras seguintes indicam função: I (Indicador), T (Transmissor), C (Controlador), V (Válvula), S (Chave/Segurança), A (Alarme).',
      'Exemplos clássicos em P&IDs: PT (transmissor de pressão), LIC (controlador indicador de nível), FCV (válvula controladora de vazão).',
    ],
    practicalExample:
      'Ao ler um fluxograma de um terminal e encontrar a sigla "LIT-102", o técnico reconhece imediatamente: Transmissor Indicador de Nível da malha 102.',
    quickCheck: {
      prompt: 'Na simbologia padrão de instrumentação (ISA), a sigla "PT" identifica um:',
      options: [
        'Indicador de temperatura',
        'Transmissor de pressão',
        'Controlador de vazão',
        'Válvula de nível',
      ],
      correctIndex: 1,
      explanation: 'P = Pressão (Pressure) e T = Transmissor (Transmitter) → Transmissor de Pressão.',
    },
  },
  {
    id: 'bridge-dt-3',
    track: 'dutos',
    order: 3,
    title: 'Medição de pressão, nível, temperatura, vazão, massa e densidade',
    summary: 'Princípios físicos por trás dos instrumentos de campo usados em tanques e dutos (manômetros, radar, termopares, placas de orifício, Coriolis).',
    prerequisiteFoundations: ['Física E5 (Stevin, Q = A·v)', 'Física E6 (Escalas)', 'Física E8–E9 (Ohm/Radar)'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Pressão: tubo de Bourdon, diafragma e células capacitivas/piezorresistivas; conversão bar/Pa/psi.',
      'Nível: pressão hidrostática diferencial (p = ρ·g·h), radar (micro-ondas — onda EM), ultrassônico (onda sonora mecânica).',
      'Temperatura: termopares (efeito Seebeck) e termorresistências Pt100 (variação de R com T).',
      'Vazão, massa e densidade: placa de orifício (pressão diferencial), turbina, medidor eletromagnético (Faraday) e medidor Coriolis (mede vazão mássica direta e densidade).',
    ],
    practicalExample:
      'Para medir nível de GLP em uma esfera pressurizada sem contato mecânico com o fluido interno, utiliza-se medidor por radar guiado ou sem contato.',
    quickCheck: {
      prompt: 'Qual medidor de vazão fornece diretamente a vazão mássica (ṁ) e também a densidade do fluido sem depender de compensação separada?',
      options: ['Placa de orifício simples', 'Tubo de Bourdon', 'Medidor tipo Coriolis', 'Termopar tipo K'],
      correctIndex: 2,
      explanation: 'O medidor mássico Coriolis mede diretamente a vazão mássica pela força de Coriolis nos tubos vibrantes e a densidade pela frequência de ressonância.',
    },
  },
  {
    id: 'bridge-dt-4',
    track: 'dutos',
    order: 4,
    title: 'Transmissores e sinais',
    summary: 'Evolução de transmissores pneumáticos (3–15 psi), eletrônicos analógicos (4–20 mA), digitais e inteligentes (HART/Fieldbus).',
    prerequisiteFoundations: ['Matemática M3 (Escalonamento linear)', 'Física E8 (Lei de Ohm)'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Pneumáticos (3–15 psi): usam ar de instrumento; ainda úteis em atmosferas altamente explosivas ou atuadores.',
      'Eletrônicos analógicos (4–20 mA CC): transmissão fiel a longas distâncias com detecção de circuito aberto (< 4 mA).',
      'Digitais e inteligentes (ex.: HART sobrepõe sinal digital sobre 4–20 mA; redes Fieldbus/Profibus): permitem diagnóstico remoto, múltiplos parâmetros e calibração digital.',
    ],
    practicalExample:
      'Em um duto monitorado por SCADA, transmissores inteligentes informam não apenas a pressão da linha, mas também diagnósticos de saúde do sensor e temperatura interna da eletrônica.',
    quickCheck: {
      prompt: 'Qual característica diferencia um transmissor inteligente (ex.: protocolo HART) de um transmissor puramente analógico?',
      options: [
        'Não mede nenhuma variável física',
        'Permite comunicação digital bidirecional e diagnósticos remotos além da variável principal',
        'Substitui a energia elétrica por vapor de água',
        'Só opera com pressão negativa',
      ],
      correctIndex: 1,
      explanation: 'Transmissores inteligentes oferecem configuração, diagnóstico e transmissão digital de dados adicionais junto ao sinal de processo.',
    },
  },
  {
    id: 'bridge-dt-5',
    track: 'dutos',
    order: 5,
    title: 'Malhas de controle abertas e fechadas',
    summary: 'Estrutura de malha aberta vs malha fechada (realimentação), ação direta vs reversa e estabilidade operacional em dutos.',
    prerequisiteFoundations: ['Matemática M5 (Equações)', 'Física E5 (Vazão/Pressão)'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Malha aberta: comando atua sem medir o resultado na saída (não corrige perturbações automaticamente).',
      'Malha fechada: sensor mede a variável controlada (PV), compara com o Setpoint (SP) e o controlador atua no elemento final para zerar o erro.',
      'Em estações de bombeamento, malhas fechadas regulam pressão de descarga e evitam golpes de aríete/sobrepressão no duto.',
    ],
    practicalExample:
      'Uma válvula reguladora controlada por PT na descarga da bomba mantém a pressão dentro do limite de projeto mesmo quando o nível do tanque de origem varia.',
    quickCheck: {
      prompt: 'O que caracteriza essencialmente uma malha de controle FECHADA?',
      options: [
        'Ausência de qualquer sensor de processo',
        'Presença de realimentação (feedback), comparando a medição atual da variável com o setpoint para corrigir o erro',
        'Uso exclusivo de operação manual sem válvulas',
        'Desligamento permanente do transmissor',
      ],
      correctIndex: 1,
      explanation: 'A realimentação da saída medida de volta ao controlador define a malha fechada.',
    },
  },
  {
    id: 'bridge-dt-6',
    track: 'dutos',
    order: 6,
    title: 'Válvulas de controle como elementos finais',
    summary: 'Corpo, atuador e posicionador; válvulas pneumáticas (ar para abrir/fechar — falha segura), hidráulicas e motorizadas (MOV).',
    prerequisiteFoundations: ['Física E3 (Forças)', 'Física E5 (Pascal e Perda de Carga)', 'Física E8'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Válvula de controle modula a vazão variando a área de passagem (gera perda de carga controlada).',
      'Atuador pneumático (mola + diafragma/pistão): permite definir posição de falha segura (Falha Aberta FO ou Falha Fechada FC) em perda de ar.',
      'Atuadores hidráulicos geram forças altíssimas para válvulas grandes; válvulas motorizadas (MOV) usam motor elétrico e são comuns em bloqueios remotos de oleodutos.',
    ],
    practicalExample:
      'Num bloqueio de emergência de linha em terminal, escolhe-se atuação com falha fechada (FC) para interromper o fluxo automaticamente se houver perda de alimentação.',
    quickCheck: {
      prompt: 'Se uma válvula de controle pneumática possui mola configurada para "Falha Fechada" (FC), o que acontece quando falta ar comprimido no atuador?',
      options: [
        'A mola empurra o obturador para a posição totalmente fechada',
        'A válvula abre 100% imediatamente',
        'A válvula passa a gerar eletricidade',
        'O transmissor para de ler temperatura apenas',
      ],
      correctIndex: 0,
      explanation: 'Na configuração Falha Fechada (air-to-open), a ausência de ar de acionamento permite que a mola feche a válvula por segurança.',
    },
  },
  {
    id: 'bridge-dt-7',
    track: 'dutos',
    order: 7,
    title: 'Sistemas instrumentados de segurança (SIS)',
    summary: 'Separação entre controle básico (BPCS) e camada independente de segurança (SIS/ESD): sensores, lógica dedicada e válvulas de bloqueio de emergência.',
    prerequisiteFoundations: ['Ponte B5–B6 (Malhas e Válvulas)', 'Física E5/E8'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'O SIS atua somente quando os limites críticos de segurança são ultrapassados, levando o processo a um estado seguro (trip / ESD).',
      'Deve ser independente do sistema básico de controle de processo (BPCS) para evitar falha simultânea por causa comum.',
      'Utiliza sensores, CLP de segurança e elementos finais dedicados (como válvulas shutdown — SDV), com conceito de nível de integridade de segurança (SIL).',
    ],
    practicalExample:
      'Se o nível de um tanque ultrapassa o alarme muito alto (LAHH), o SIS fecha automaticamente a válvula SDV de recebimento para evitar transbordamento.',
    quickCheck: {
      prompt: 'Qual a regra fundamental de arquitetura entre o Sistema Instrumentado de Segurança (SIS) e o controle normal de processo (BPCS)?',
      options: [
        'Devem compartilhar exatamente o mesmo sensor e a mesma válvula sem redundância',
        'O SIS deve ser independente para atuar de forma segura caso o controle normal falhe',
        'O SIS só funciona se o operador confirmar manualmente a cada minuto',
        'O SIS serve para otimizar lucro diário, não segurança',
      ],
      correctIndex: 1,
      explanation: 'Independência entre camada de controle básico e camada instrumentada de segurança evita que uma única falha desarme controle e proteção ao mesmo tempo.',
    },
  },
  {
    id: 'bridge-dt-8',
    track: 'dutos',
    order: 8,
    title: 'Mecânica geral e conservação de energia',
    summary: 'Síntese aplicada de estática (suportes e torque), cinemática (passagem de PIGs), dinâmica e conservação da energia mecânica em transporte.',
    prerequisiteFoundations: ['Física E2–E4 (Cinemática, Newton, Energia)', 'Matemática M2–M5'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Estática (ΣF = 0 e ΣM = 0) sustenta o cálculo de apoios, tubulações e torque de aperto.',
      'Cinemática (v = Δx/Δt e gráficos) acompanha deslocamento de PIGs instrumentados e bateladas em dutos.',
      'Conservação de energia relaciona altura topográfica (m·g·h), pressão e velocidade ao longo do perfil do duto.',
    ],
    practicalExample:
      'Ao bombear petróleo morro acima até uma elevação de 100 m, a energia fornecida precisa vencer a variação de energia potencial gravitacional mais as perdas por atrito.',
    quickCheck: {
      prompt: 'Para um suporte rígido de duto estar em equilíbrio estático completo (sem transladar nem girar), exige-se:',
      options: [
        'Apenas velocidade constante diferente de zero',
        'Soma das forças resultante nula (ΣF = 0) e soma dos momentos/torques nula (ΣM = 0)',
        'Que todas as forças sejam verticais apenas',
        'Apenas energia cinética máxima',
      ],
      correctIndex: 1,
      explanation: 'Equilíbrio estático de corpo rígido exige equilíbrio de translação (ΣF = 0) e equilíbrio de rotação (ΣM = 0).',
    },
  },
  {
    id: 'bridge-dt-9',
    track: 'dutos',
    order: 9,
    title: 'Propriedades dos fluidos, hidrostática, escoamento e perda de carga',
    summary: 'Aplicação direta do módulo expandido de Fluidos (Física E5) à operação de oleodutos, gasodutos e parques de tanques.',
    prerequisiteFoundations: ['Física E5 (Módulo completo de Fluidos)', 'Matemática M3–M5'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Densidade (ρ) e viscosidade (μ) definem o comportamento do derivado bombeado e a pressão hidrostática nos tanques.',
      'Vazão (Q = A·v e ṁ = ρ·Q) e continuidade (A₁·v₁ = A₂·v₂) controlam velocidades permissíveis no duto.',
      'Regimes (Reynolds) e perda de carga distribuída/localizada explicam quedas de pressão ao longo da linha e necessidade de estações intermediárias.',
    ],
    practicalExample:
      'Em um trecho de duto com várias válvulas e curvas fechadas, a perda de carga localizada soma-se à perda distribuída, reduzindo a pressão disponível no terminal receptor.',
    quickCheck: {
      prompt: 'Em um duto de vazão constante, se um trecho recebe diâmetro menor pela metade (D₂ = D₁/2), o que ocorre com a velocidade média e com a tendência de perda de carga?',
      options: [
        'A velocidade cai e a perda de carga zera',
        'A velocidade quadruplica (4·v₁) e a perda de carga aumenta fortemente',
        'A velocidade dobra e a perda de carga cai pela metade',
        'Nada muda porque a vazão é constante',
      ],
      correctIndex: 1,
      explanation: 'Reduzir o diâmetro à metade reduz a área para ¼, quadruplicando v. Como a perda de carga cresce com v² e 1/D, ela sobe drasticamente.',
    },
  },
  {
    id: 'bridge-dt-10',
    track: 'dutos',
    order: 10,
    title: 'Transmissão de calor e máquinas térmicas',
    summary: 'Perdas térmicas em dutos isolados (condução/convecção/radiação) e ciclos de turbinas/motores que acionam bombas e compressores.',
    prerequisiteFoundations: ['Física E6 (Propagação de Calor)', 'Física E7 (Termodinâmica e Máquinas Térmicas)'],
    originLabel: 'edital Transpetro 2026.3 — Ênfase 4',
    keyPoints: [
      'Isolamento térmico com materiais de baixo k (Lei de Fourier) reduz perda de calor de óleos pesados aquecidos ao longo do duto.',
      'Radiação (propaga-se no vácuo) e convecção influenciam aquecimento solar de tanques e resfriamento ao vento.',
      'Máquinas térmicas obedecem às 1ª e 2ª Leis da Termodinâmica: sempre há rejeição de calor Q_c e o limite máximo teórico é η_Carnot = 1 − T_c/T_h (em Kelvin).',
    ],
    practicalExample:
      'Tanques de gasolina ou nafta costumam receber pintura branca ou refletiva para reduzir absorção de radiação solar e diminuir perdas por evaporação.',
    quickCheck: {
      prompt: 'Pintar tanques de derivados voláteis com tinta branca/refletiva reduz o aquecimento do tanque principalmente por diminuir o ganho de calor via:',
      options: [
        'Condução no vácuo absoluto',
        'Radiação térmica solar',
        'Empuxo hidrostático',
        'Pressão de Pascal',
      ],
      correctIndex: 1,
      explanation: 'Superfícies claras e polidas refletem melhor a radiação eletromagnética solar, reduzindo a energia absorvida por radiação térmica.',
    },
  },
];
