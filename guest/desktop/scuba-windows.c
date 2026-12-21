/* Lists windows for agents: id, x, y, width, height, focused, title, separated by tabs. */
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned char *prop(Display *d, Window w, const char *name, Atom type, unsigned long *n) {
  Atom t; int f; unsigned long left; unsigned char *p = NULL; *n = 0;
  if (XGetWindowProperty(d, w, XInternAtom(d, name, False), 0, 65536, False, type, &t, &f, n, &left, &p) != Success || !p || !*n) { if (p) XFree(p); return NULL; }
  return p;
}
static int ignore(Display *d, XErrorEvent *e) { (void)d; (void)e; return 0; }  /* a window can close while we list */
int main(void) {
  Display *d = XOpenDisplay(NULL); if (!d) { fprintf(stderr, "scuba-windows: no display\n"); return 1; }
  XSetErrorHandler(ignore); Window root = DefaultRootWindow(d), active = 0, child; unsigned long n, k;
  Window *w = (Window *)prop(d, root, "_NET_ACTIVE_WINDOW", XA_WINDOW, &n); if (w) active = w[0];
  w = (Window *)prop(d, root, "_NET_CLIENT_LIST_STACKING", XA_WINDOW, &n);
  if (!w) w = (Window *)prop(d, root, "_NET_CLIENT_LIST", XA_WINDOW, &n);
  for (unsigned long i = 0; w && i < n; i++) {
    XWindowAttributes a; int x, y; if (!XGetWindowAttributes(d, w[i], &a) || a.map_state != IsViewable) continue;
    XTranslateCoordinates(d, w[i], root, 0, 0, &x, &y, &child);
    char *t = (char *)prop(d, w[i], "_NET_WM_NAME", XInternAtom(d, "UTF8_STRING", False), &k), *f = t; if (!t) XFetchName(d, w[i], &f);
    for (char *c = f; c && *c; c++) if (*c == '\n' || *c == '\t') *c = ' ';
    printf("0x%lx\t%d\t%d\t%d\t%d\t%d\t%s\n", w[i], x, y, a.width, a.height, w[i] == active, f ? f : "");
  }
  return 0;
}
