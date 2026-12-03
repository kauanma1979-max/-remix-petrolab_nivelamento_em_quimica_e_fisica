import { Fragment, ReactNode } from 'react';

const SUB_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
};

const SUP_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

/**
 * Formata notações ASCII comuns em equações/fórmulas científicas (sem alterar dados salvos).
 * Ex.: -> vira →, <-> vira ⇌, ^2 vira ², H2O vira H₂O quando isolado, etc.
 */
export function formatScienceNotation(raw: string): string {
  return raw
    .replace(/<->|<=>/g, '⇌')
    .replace(/-->|->/g, '→')
    .replace(/\^([0-9+-]+)/g, (_, chars: string) =>
      chars
        .split('')
        .map((c) => SUP_MAP[c] ?? c)
        .join('')
    )
    .replace(/_([0-9]+)/g, (_, digits: string) =>
      digits
        .split('')
        .map((c) => SUB_MAP[c] ?? c)
        .join('')
    );
}

/**
 * Renderiza uma expressão científica ou fórmula destacando setas de reação e sub/sobrescritos.
 */
export function ScientificFormula({
  expression,
  className = '',
}: {
  expression: string;
  className?: string;
}) {
  const formatted = formatScienceNotation(expression);
  const parts = formatted.split(/(→|⇌|──▶|=)/g);

  return (
    <span className={`font-mono tracking-tight ${className}`}>
      {parts.map((part, idx) => {
        if (part === '→' || part === '⇌' || part === '──▶') {
          return (
            <span key={idx} className="mx-1 text-cyan-300 font-bold" aria-hidden="false">
              {part}
            </span>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}

/**
 * Renderiza texto didático destacando fórmulas entre parênteses ou símbolos químicos comuns.
 */
export function ScienceText({ text }: { text: string }): ReactNode {
  return <>{formatScienceNotation(text)}</>;
}
