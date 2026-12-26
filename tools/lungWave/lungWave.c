// Ecuación de ondas 2D (p_tt = c² ∇²p) en una pared de tejido sobre un pulmón de alvéolos llenos de aire (p = 0 en el gas): de dónde sale la
// neblina que se ve bajo la pleura y qué parte de ella se mueve con el pulmón (decisión 89). Uso y resultados, en README.md.
//
//   lungWave <semilla> <pared 0|1> <fracción de gas> <diámetro mm> <deslizamientos mm…>
//
// Escribe una línea por deslizamiento: la línea central conformada (I, Q), cada 0,05 mm entre 12 y 36 mm de la sonda.
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define NX 1760
#define NY 960
static const double DX = 0.025e-3, C0 = 1540, F0 = 3.5e6; // 17,6 celdas por longitud de onda
#define NE 48
static unsigned long long S; static double U(void) { S ^= S << 13; S ^= S >> 7; S ^= S << 17; return (S >> 11) * 0x1p-53; }
static double G(void) { return sqrt(-2 * log(U() + 1e-300)) * cos(6.283185307 * U()); }
int main(int n, char **a) {
  S = 88172645463325252ULL ^ (strtoull(a[1], 0, 10) * 0x9E3779B97F4A7C15ULL); for (int i = 0; i < 20; i++) U();
  int wall = atoi(a[2]); double frac = atof(a[3]), dia = atof(a[4]) * 1e-3;
  const double DT = 0.45 * DX / C0; const int yT = 60, yP = yT + (int)(16e-3 / DX); // sonda; pleura a 16 mm de ella
  const double T = 2 * 38e-3 / C0; const int NT = T / DT;
  // pulmón: discos sin solaparse, más ancho que la malla para poder deslizarlo; 60 µm de tejido (pleura visceral) encima
  const int LX = NX + 400, y0 = yP + 3; unsigned char *gas = calloc(LX * NY, 1); const int depth = NY - y0;
  double area = 0, want = frac * LX * depth; long tries = 0; const double r0 = dia / DX / 2;
  while (area < want && tries < 6000000) { tries++; double r = r0 * (0.75 + 0.5 * U()) * (tries > 1500000 ? 0.6 : 1); int cx = U() * LX, cy = y0 + r + U() * (depth - r); int R = r + 1, ok = 1;
    for (int j = -R; j <= R && ok; j += 1) for (int i = -R; i <= R; i += 1) if (i * i + j * j <= (r + .7) * (r + .7)) { int x = cx + i, y = cy + j; if (x < 0 || x >= LX || y >= NY) continue; if (y < y0 || gas[y * LX + x]) { ok = 0; break; } }
    if (!ok) continue;
    for (int j = -R; j <= R; j++) for (int i = -R; i <= R; i++) if (i * i + j * j <= r * r) { int x = cx + i, y = cy + j; if (x >= 0 && x < LX && y < NY && y >= y0) { gas[y * LX + x] = 1; area++; } } }
  fprintf(stderr, "gas %.3f\n", area / LX / depth);
  float *c2 = malloc(sizeof(float) * NX * NY), *damp = malloc(sizeof(float) * NX * NY);
  // pared: moteado débil de la velocidad (0,8 %) y cuatro planos fasciales con ondulación; quieta
  double ph[4], am[4]; for (int k = 0; k < 4; k++) { ph[k] = 6.28 * U(); am[k] = 0.3 + 0.4 * U(); }
  float *w = calloc(NX * NY, sizeof(float));
  if (wall) { for (int y = 0; y < yP; y += 3) for (int x = 0; x < NX; x += 3) { float g = 0.008 * G(); for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) if (y + j < yP && x + i < NX) w[(y + j) * NX + x + i] = g; }
    for (int k = 0; k < 4; k++) for (int x = 0; x < NX; x++) { int y = yT + (3e-3 + k * 3.2e-3 + am[k] * 1e-3 * sin(x * DX / 9e-3 * 6.28 + ph[k])) / DX; for (int j = 0; j < 4; j++) w[(y + j) * NX + x] += 0.05; } }
  const double cr = C0 * DT / DX; const int B = 56;
  for (int y = 0; y < NY; y++) for (int x = 0; x < NX; x++) { double c = 1 + w[y * NX + x]; c2[y * NX + x] = cr * cr * c * c; int d = x < NX - 1 - x ? x : NX - 1 - x; if (y < d) d = y; if (NY - 1 - y < d) d = NY - 1 - y; double e = d < B ? (B - d) / (double)B : 0; damp[y * NX + x] = 0.09 * e * e; }
  int ex[NE]; const double pitch = 0.32e-3; for (int e = 0; e < NE; e++) ex[e] = NX / 2 + (int)round((e - (NE - 1) / 2.0) * pitch / DX);
  float *rf = malloc(sizeof(float) * NE * NT);
  for (int g = 5; g < n; g++) { const int sh = (int)round(atof(a[g]) * 1e-3 / DX);
    float *p = calloc(NX * NY, 4), *q = calloc(NX * NY, 4); unsigned char *m = malloc(NX * NY); for (int y = 0; y < NY; y++) for (int x = 0; x < NX; x++) m[y * NX + x] = !(y >= y0 && gas[y * LX + x + sh]);
    const double zf = 18e-3; double dl[NE], dm = 0; for (int e = 0; e < NE; e++) { double x = (ex[e] - NX / 2) * DX; dl[e] = sqrt(x * x + zf * zf) / C0; if (dl[e] > dm) dm = dl[e]; }
    const double sg = 0.28e-6, t0 = 3 * sg; float *P = p, *Q = q;
    for (int t = 0; t < NT; t++) { float *PP = P, *QQ = Q;
#pragma omp parallel for
      for (int b = 0; b < 16; b++) { int ya = 1 + b * (NY - 2) / 16, yb = 1 + (b + 1) * (NY - 2) / 16;
        for (int y = ya; y < yb; y++) { const float *c = PP + y * NX, *u = c - NX, *d = c + NX, *k = c2 + y * NX, *s = damp + y * NX; float *o = QQ + y * NX; const unsigned char *mm = m + y * NX;
          for (int x = 1; x < NX - 1; x++) { float L = u[x] + d[x] + c[x - 1] + c[x + 1] - 4 * c[x]; o[x] = mm[x] * ((2 * c[x] - o[x] * (1 - s[x]) + k[x] * L) / (1 + s[x])); } } }
      double tt = t * DT; for (int e = 0; e < NE; e++) { double z = tt - t0 - (dm - dl[e]); if (fabs(z) < 4 * sg) { float s = exp(-z * z / 2 / sg / sg) * sin(6.283185307 * F0 * z) * (0.5 + 0.5 * cos(3.14159 * (e - (NE - 1) / 2.0) / (NE / 2.0))); for (int i = -4; i <= 4; i++) Q[yT * NX + ex[e] + i] += s; } rf[e * NT + t] = Q[yT * NX + ex[e]]; }
      float *h = P; P = Q; Q = h; }
    free(p); free(q); free(m);
    // conformación de la línea central (apertura dinámica F/2) e IQ, cada 0,05 mm bajo la sonda hasta 36 mm
    printf("%s", a[g]);
    for (double z = 12e-3; z < 36e-3; z += 0.05e-3) { double I = 0, Qd = 0, W = 0; const double half = z / 2 / 2;
      for (int k = -40; k <= 40; k++) { double dt = k * 0.02e-6, win = exp(-dt * dt / 2 / (0.25e-6 * 0.25e-6)); double s = 0;
        for (int e = 0; e < NE; e++) { double x = (ex[e] - NX / 2) * DX; if (fabs(x) > half) continue; double tr = t0 + (dm - zf / C0) + z / C0 + sqrt(x * x + z * z) / C0 + dt; double f = tr / DT; int i = f; if (i < 0 || i + 1 >= NT) continue; double r = f - i; double ap = 0.54 + 0.46 * cos(3.14159 * x / half); s += ap * ((1 - r) * rf[e * NT + i] + r * rf[e * NT + i + 1]); }
        double ph = 6.283185307 * F0 * (2 * z / C0 + dt); I += win * s * cos(ph); Qd += win * s * sin(ph); W += win; }
      printf(" %.5g %.5g", I / W, Qd / W); }
    printf("\n"); fflush(stdout); }
}
