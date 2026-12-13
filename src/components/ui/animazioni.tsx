import { useEffect, useRef } from "react";
import { animate } from "animejs";

/**
 * Entrata di elementi di una lista: dissolvenza e salita di pochi pixel, con un piccolo
 * scaglionamento (massimo 8 elementi, poi tutti insieme). Si spiega con `{...entrata(i)}`
 * su un componente `motion.*`. `MotionConfig reducedMotion="user"` (in main.tsx) la riduce
 * a una semplice dissolvenza per chi preferisce meno movimento.
 */
export const entrata = (indice = 0) => ({
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.25, ease: [0.2, 0.7, 0.2, 1] as const, delay: Math.min(indice, 8) * 0.03 },
});

/** Comparsa di menu e pannelli: brevissima dissolvenza con un piccolo scivolamento, in uscita lo stesso al contrario */
export const comparsa = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.15, ease: [0.2, 0.7, 0.2, 1] as const },
};

const riduciMovimento = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Numero che scorre dal valore precedente a quello nuovo (anime.js); senza movimento si aggiorna subito */
export function NumeroAnimato({ valore, formatta }: { valore: number; formatta: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const precedente = useRef(valore);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (riduciMovimento() || precedente.current === valore) {
      el.textContent = formatta(valore);
      precedente.current = valore;
      return;
    }
    const stato = { v: precedente.current };
    const anim = animate(stato, {
      v: valore,
      duration: 600,
      ease: "outCubic",
      onUpdate: () => {
        el.textContent = formatta(stato.v);
      },
      onComplete: () => {
        el.textContent = formatta(valore);
      },
    });
    precedente.current = valore;
    return () => {
      anim.pause();
    };
    // `formatta` è una funzione pura passata inline: conta solo il valore
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valore]);

  return <span ref={ref}>{formatta(valore)}</span>;
}
