// scuba-agentd: runs commands and moves files for the host over a virtio-serial port.
// Frame: u32 length, u8 type, u32 id, payload. Control payloads are NUL-terminated key=value strings.
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/random.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { EXEC = 1, STDIN, STDIN_EOF, KILL, READ, WRITE, DATA_IN, STAT, LIST, SYNC, PING };
enum { STDOUT = 64, STDERR, EXITED, DATA, OK, ERR, HELLO };
#define MAXFRAME (1u << 20)
#define MAXJOBS 64
struct job { uint32_t id; pid_t pid; int in, out, err, exited, status, timedout; int64_t deadline, start; char *q; size_t qn, qo; int eof; };
static struct job jobs[MAXJOBS];
static struct { uint32_t id; int fd; uint64_t left; } wr = { .fd = -1 };
static int port, sigpipe[2];

static int64_t now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000LL + t.tv_nsec / 1000000; }
static void put(const void *p, size_t n) {
  const char *c = p;
  while (n) { ssize_t k = write(port, c, n); if (k > 0) { c += k; n -= (size_t)k; } else if (k < 0 && errno == EAGAIN) { struct pollfd f = { port, POLLOUT, 0 }; poll(&f, 1, 1000); } else if (k < 0 && errno != EINTR) return; }
}
static void frame(int type, uint32_t id, const void *p, uint32_t n) {
  static char b[9 + 65536]; memcpy(b, &n, 4); b[4] = (char)type; memcpy(b + 5, &id, 4);
  if (n <= 65536) { memcpy(b + 9, p, n); put(b, 9 + n); } else { put(b, 9); put(p, n); }
}
static void fail_with(uint32_t id, int e, const char *why) { char b[160]; int n = snprintf(b, sizeof b, "errno=%d%cmessage=%s", e, 0, why); frame(ERR, id, b, (uint32_t)n + 1); }
static void fail(uint32_t id, int e) { fail_with(id, e, strerror(e)); }
static const char *kv(const char *p, uint32_t n, const char *k, const char *prev) {  // value of key k after prev
  size_t l = strlen(k); const char *e = p + n;
  if (prev) p = prev + strlen(prev) + 1;
  for (; p < e; p += strlen(p) + 1) if (!strncmp(p, k, l) && p[l] == '=') return p + l + 1;
  return NULL;
}
static struct job *find(uint32_t id) { for (int i = 0; i < MAXJOBS; i++) if (jobs[i].pid && jobs[i].id == id) return &jobs[i]; return NULL; }
// With its header, a data frame of this size fits in one message of the port. The host then never sees a part of it.
#define CHUNK (32768 - 9)
static void shut(int *fd) { if (*fd >= 0) close(*fd); *fd = -1; }

static void do_exec(uint32_t id, const char *p, uint32_t n) {
  struct job *j = NULL; for (int i = 0; i < MAXJOBS && !j; i++) if (!jobs[i].pid) j = &jobs[i];
  if (!j) return fail(id, EAGAIN);
  const char *cmd = kv(p, n, "cmd", NULL), *cwd = kv(p, n, "cwd", NULL), *to = kv(p, n, "timeout", NULL), *uid = kv(p, n, "uid", NULL), *v = NULL;
  size_t ac = 0, max = 4; for (v = NULL; (v = kv(p, n, "arg", v));) max++;
  char **argv = calloc(max, sizeof *argv); if (!argv) return fail(id, ENOMEM);
  if (cmd) { argv[0] = "/bin/sh"; argv[1] = "-c"; argv[2] = (char *)cmd; ac = 3; }
  else while ((v = kv(p, n, "arg", v))) argv[ac++] = (char *)v;
  int a[2] = {-1, -1}, b[2] = {-1, -1}, c[2] = {-1, -1}, x[2] = {-1, -1}; pid_t pid = -1;
  if (!ac) errno = EINVAL; else if (!pipe2(a, O_CLOEXEC) && !pipe2(b, O_CLOEXEC) && !pipe2(c, O_CLOEXEC) && !pipe2(x, O_CLOEXEC)) pid = fork();
  if (pid < 0) { fail(id, errno); for (int i = 0; i < 2; i++) { shut(&a[i]); shut(&b[i]); shut(&c[i]); shut(&x[i]); } free(argv); return; }
  if (!pid) {
    setsid(); dup2(a[0], 0); dup2(b[1], 1); dup2(c[1], 2); signal(SIGPIPE, SIG_DFL);
    for (v = NULL; (v = kv(p, n, "env", v));) putenv((char *)v);
    int e = 0; if (cwd && chdir(cwd)) e = errno; else if (uid && (setgid((gid_t)atoi(uid)) || setuid((uid_t)atoi(uid)))) e = errno;
    if (!e) { execvp(argv[0], argv); e = errno; }
    (void)!write(x[1], &e, sizeof e); _exit(127);
  }
  free(argv); close(a[0]); close(b[1]); close(c[1]); close(x[1]);
  int e = 0; ssize_t k = read(x[0], &e, sizeof e); close(x[0]);
  if (k == sizeof e) { waitpid(pid, NULL, 0); close(a[1]); close(b[0]); close(c[0]); return fail(id, e); }
  fcntl(a[1], F_SETFL, O_NONBLOCK); fcntl(b[0], F_SETFL, O_NONBLOCK); fcntl(c[0], F_SETFL, O_NONBLOCK);
  *j = (struct job){ .id = id, .pid = pid, .in = a[1], .out = b[0], .err = c[0], .start = now_ms() };
  j->deadline = to && atoll(to) > 0 ? j->start + atoll(to) : 0;
}
static void feed(struct job *j) {
  while (j->qo < j->qn && j->in >= 0) { ssize_t k = write(j->in, j->q + j->qo, j->qn - j->qo); if (k > 0) j->qo += (size_t)k; else if (errno == EAGAIN) return; else { shut(&j->in); break; } }
  free(j->q); j->q = NULL; j->qn = j->qo = 0; if (j->eof) shut(&j->in);
}
static int drain(struct job *j, int *fd, int type) {  // 1 = got data
  static char b[CHUNK]; ssize_t k = *fd < 0 ? -1 : read(*fd, b, sizeof b);
  if (k > 0) { frame(type, j->id, b, (uint32_t)k); return 1; }
  if (*fd >= 0 && (k == 0 || errno != EAGAIN)) shut(fd);
  return 0;
}
static void reap(void) {
  int st; pid_t p; while ((p = waitpid(-1, &st, WNOHANG)) > 0) for (int i = 0; i < MAXJOBS; i++) if (jobs[i].pid == p) { jobs[i].exited = 1; jobs[i].status = st; }
}
static void finish(struct job *j) {  // the main process is gone: send what is left and stop, even if a child keeps the pipe
  while (drain(j, &j->out, STDOUT)) {} while (drain(j, &j->err, STDERR)) {}
  char b[128]; int s = j->status, n = snprintf(b, sizeof b, "code=%d%csignal=%d%ctimedout=%d%cms=%lld", WIFEXITED(s) ? WEXITSTATUS(s) : -1, 0, WIFSIGNALED(s) ? WTERMSIG(s) : 0, 0, j->timedout, 0, (long long)(now_ms() - j->start));
  frame(EXITED, j->id, b, (uint32_t)n + 1); shut(&j->in); shut(&j->out); shut(&j->err); free(j->q); *j = (struct job){0};
}
// A pipe or a device can block or never end, and that would stop every other request. O_NONBLOCK keeps `open` itself from waiting.
#define NOT_FILE "Not a regular file. Use a command for pipes and devices"
static void do_read(uint32_t id, const char *p, uint32_t n) {
  const char *path = kv(p, n, "path", NULL), *max = kv(p, n, "max", NULL); static char b[CHUNK]; ssize_t k; struct stat s; unsigned long long left = max ? strtoull(max, NULL, 10) : ~0ull;
  int fd = path ? open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK) : -1; if (fd < 0) return fail(id, path ? errno : EINVAL);
  if (fstat(fd, &s) || !S_ISREG(s.st_mode)) { close(fd); return S_ISDIR(s.st_mode) ? fail(id, EISDIR) : fail_with(id, EINVAL, NOT_FILE); }
  while ((k = read(fd, b, sizeof b)) > 0) { if ((unsigned long long)k > left) { close(fd); return fail_with(id, EFBIG, "The file is larger than the limit"); } left -= (unsigned long long)k; frame(DATA, id, b, (uint32_t)k); }
  int e = errno; close(fd); if (k < 0) fail(id, e); else frame(OK, id, "", 0);
}
static void write_done(void) { int e = close(wr.fd) ? errno : 0; wr.fd = -1; if (e) fail(wr.id, e); else frame(OK, wr.id, "", 0); }
static void do_write(uint32_t id, const char *p, uint32_t n) {
  const char *path = kv(p, n, "path", NULL), *mode = kv(p, n, "mode", NULL), *size = kv(p, n, "size", NULL);
  if (!path || !size) return fail(id, EINVAL);
  if (kv(p, n, "mkdirs", NULL)) { char *d = strdup(path); for (char *s = d + 1; (s = strchr(s, '/')); *s++ = '/') { *s = 0; mkdir(d, 0755); } free(d); }
  if (wr.fd >= 0) close(wr.fd);
  wr.fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NONBLOCK, mode ? (mode_t)strtol(mode, NULL, 8) : 0644); wr.id = id; wr.left = strtoull(size, NULL, 10);
  struct stat s; if (wr.fd < 0) return errno == ENXIO ? fail_with(id, EINVAL, NOT_FILE) : fail(id, errno);
  if (fstat(wr.fd, &s) || !S_ISREG(s.st_mode)) { close(wr.fd); wr.fd = -1; return fail_with(id, EINVAL, NOT_FILE); }
  if (mode) fchmod(wr.fd, (mode_t)strtol(mode, NULL, 8));
  if (!wr.left) write_done();
}
static void do_data(uint32_t id, const char *p, uint32_t n) {
  if (wr.fd < 0 || wr.id != id) return;
  while (n && wr.left) { ssize_t k = write(wr.fd, p, n); if (k < 0) { int e = errno; close(wr.fd); wr.fd = -1; return fail(id, e); } p += k; n -= (uint32_t)k; wr.left -= (uint64_t)k; }
  if (!wr.left) write_done();
}
static const char *kind(mode_t m) { return S_ISDIR(m) ? "dir" : S_ISLNK(m) ? "link" : S_ISREG(m) ? "file" : "other"; }
static void do_stat(uint32_t id, const char *p, uint32_t n) {
  const char *path = kv(p, n, "path", NULL); struct stat s; if (!path || lstat(path, &s)) return fail(id, path ? errno : EINVAL);
  char b[160]; int k = snprintf(b, sizeof b, "type=%s%csize=%lld%cmode=%o%cmtime=%lld", kind(s.st_mode), 0, (long long)s.st_size, 0, s.st_mode & 07777, 0, (long long)s.st_mtime); frame(OK, id, b, (uint32_t)k + 1);
}
static void do_list(uint32_t id, const char *p, uint32_t n) {  // records: type NUL size NUL name NUL
  const char *path = kv(p, n, "path", NULL); DIR *d = path ? opendir(path) : NULL; if (!d) return fail(id, path ? errno : EINVAL);
  struct dirent *e; while ((e = readdir(d))) { if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue; struct stat s; if (fstatat(dirfd(d), e->d_name, &s, AT_SYMLINK_NOFOLLOW)) continue;
    char b[400]; int k = snprintf(b, sizeof b, "%s%c%lld%c%s", kind(s.st_mode), 0, (long long)s.st_size, 0, e->d_name); frame(DATA, id, b, (uint32_t)k + 1); }
  closedir(d); frame(OK, id, "", 0);
}
static void do_sync(uint32_t id, const char *p, uint32_t n) {  // after a restore: correct the clock, add fresh entropy
  const char *t = kv(p, n, "time_us", NULL), *h = kv(p, n, "entropy", NULL);
  if (t) { long long us = atoll(t); struct timeval tv = { us / 1000000, us % 1000000 }; settimeofday(&tv, NULL); }
  if (h) { struct { struct rand_pool_info i; unsigned char b[64]; } r = {0}; size_t k = strlen(h) / 2; if (k > 64) k = 64; for (size_t i = 0; i < k; i++) sscanf(h + 2 * i, "%2hhx", &r.b[i]);
    r.i.entropy_count = (int)k * 8; r.i.buf_size = (int)k; int f = open("/dev/urandom", O_WRONLY | O_CLOEXEC); if (f >= 0) { ioctl(f, RNDADDENTROPY, &r); ioctl(f, RNDRESEEDCRNG); close(f); } }
  frame(OK, id, "", 0);
}
static void handle(int type, uint32_t id, char *p, uint32_t n) {
  struct job *j;
  switch (type) {
    case EXEC: do_exec(id, p, n); break;
    case STDIN: if ((j = find(id)) && j->in >= 0) { j->q = realloc(j->q, j->qn + n); memcpy(j->q + j->qn, p, n); j->qn += n; feed(j); } break;
    case STDIN_EOF: if ((j = find(id))) { j->eof = 1; feed(j); } break;
    case KILL: if ((j = find(id))) { const char *s = kv(p, n, "signal", NULL); kill(-j->pid, s ? atoi(s) : SIGKILL); } break;
    case READ: do_read(id, p, n); break; case WRITE: do_write(id, p, n); break; case DATA_IN: do_data(id, p, n); break;
    case STAT: do_stat(id, p, n); break; case LIST: do_list(id, p, n); break; case SYNC: do_sync(id, p, n); break;
    case PING: frame(OK, id, "", 0); break; default: fail(id, ENOSYS);
  }
}
static void on_chld(int s) { (void)s; int e = errno; (void)!write(sigpipe[1], "", 1); errno = e; }
static int open_port(void) {
  for (int i = 0; i < 200; i++) {
    for (int d = 0; d < 4; d++) { char p[64], nm[64] = ""; snprintf(p, sizeof p, "/sys/class/virtio-ports/vport%dp1/name", d); FILE *f = fopen(p, "re"); if (!f) continue; if (fgets(nm, sizeof nm, f)) nm[strcspn(nm, "\n")] = 0; fclose(f);
      if (!strcmp(nm, "org.scuba.agent")) { snprintf(p, sizeof p, "/dev/vport%dp1", d); int fd = open(p, O_RDWR | O_NONBLOCK | O_CLOEXEC); if (fd >= 0) return fd; } }
    usleep(10000);
  }
  return -1;
}
int main(void) {
  if ((port = open_port()) < 0) { fprintf(stderr, "scuba-agentd: no agent port\n"); return 1; }
  if (pipe2(sigpipe, O_CLOEXEC | O_NONBLOCK)) return 1;
  signal(SIGPIPE, SIG_IGN); struct sigaction sa = { .sa_handler = on_chld, .sa_flags = SA_RESTART | SA_NOCLDSTOP }; sigaction(SIGCHLD, &sa, NULL);
  static char in[MAXFRAME + 9 + 1]; size_t have = 0;
  frame(HELLO, 0, "version=1", 10);
  for (;;) {
    struct pollfd f[2 + 3 * MAXJOBS]; int n = 2; int64_t t = now_ms(), wait = -1;
    f[0] = (struct pollfd){ port, POLLIN, 0 }; f[1] = (struct pollfd){ sigpipe[0], POLLIN, 0 };
    for (int i = 0; i < MAXJOBS; i++) { struct job *j = &jobs[i]; if (!j->pid) continue;
      if (j->out >= 0) f[n++] = (struct pollfd){ j->out, POLLIN, 0 };
      if (j->err >= 0) f[n++] = (struct pollfd){ j->err, POLLIN, 0 };
      if (j->in >= 0 && j->qn) f[n++] = (struct pollfd){ j->in, POLLOUT, 0 };
      if (j->deadline) { int64_t l = j->deadline - t; if (l < 0) l = 0; if (wait < 0 || l < wait) wait = l; } }
    if (poll(f, (nfds_t)n, (int)wait) < 0 && errno != EINTR) return 1;
    char junk[64]; while (read(sigpipe[0], junk, sizeof junk) > 0) {}
    reap(); t = now_ms();
    for (int i = 0; i < MAXJOBS; i++) { struct job *j = &jobs[i]; if (!j->pid) continue;
      if (j->exited) { finish(j); continue; }
      drain(j, &j->out, STDOUT); drain(j, &j->err, STDERR); if (j->qn) feed(j);
      if (j->deadline && t >= j->deadline) { j->timedout = 1; j->deadline = 0; kill(-j->pid, SIGKILL); } }
    if (f[0].revents & (POLLIN | POLLHUP)) {
      ssize_t k = read(port, in + have, MAXFRAME + 9 - have);
      if (k > 0) have += (size_t)k; else if (k == 0) usleep(5000);
      size_t o = 0; while (have - o >= 9) { uint32_t l, id; memcpy(&l, in + o, 4); memcpy(&id, in + o + 5, 4); if (l > MAXFRAME) { have = o = 0; break; } if (have - o < 9 + l) break; char save = in[o + 9 + l]; in[o + 9 + l] = 0; handle(in[o + 4], id, in + o + 9, l); in[o + 9 + l] = save; o += 9 + l; }
      memmove(in, in + o, have - o); have -= o;
    }
  }
}
