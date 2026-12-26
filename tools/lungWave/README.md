# Cálculo de onda completa de la neblina bajo la pleura

De dónde sale la neblina que se ve bajo la pleura de un pulmón sano, y qué parte de ella se mueve con el pulmón (decisión 89).

`lungWave.c` resuelve la ecuación de ondas en 2D sobre una pared de tejido (moteado y cuatro planos fasciales) y un pulmón de alvéolos llenos de
aire, con una sonda de 48 elementos a 3,5 MHz. Repite el disparo con el pulmón desplazado y la pared quieta. `correlation.ts` da el nivel de la
neblina y cuánto se parece a la de antes de desplazarlo.

```bash
cc -O3 -ffast-math -o lungWave tools/lungWave/lungWave.c -lm
```

```bash
./lungWave 1 1 0.62 0.25 0 0.1 0.2 0.5 1 2 3 > pared-1.txt
```

```bash
npx tsx tools/lungWave/correlation.ts pared-1.txt
```

Con `-fopenmp` usa todos los núcleos. Una semilla con siete desplazamientos tarda alrededor de un minuto sin él.

## Resultados

Gas 0,62 y alvéolos de 0,25 mm, media de ocho pulmones:

| Qué                           | Nivel bajo la pleura | Correlación al desplazar el pulmón    |
| ----------------------------- | -------------------- | ------------------------------------- |
| Con la pared                  | −43 a −45 dB         | cae en 0,2 mm y se queda en 0,75–0,85 |
| Sin la pared (agua homogénea) | −92 a −101 dB        | no hay neblina que comparar           |

La parte que se queda depende del pulmón (cinco pulmones por caso): 0,87–0,97 con alvéolos de 0,20 mm, 0,32–0,61 con 0,35 mm y 0,1–0,7 con un 45 % de
gas.

## Límites

Es una simulación en dos dimensiones, sin atenuación, con el gas como una frontera libre y sin elevación. Vale para saber qué mecanismo domina,
no para fijar un nivel en decibelios.
