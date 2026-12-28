// PID 1 in the preparation image. Only this process exists in userspace at the checkpoint.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/random.h>
#include <stdint.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/time.h>
#include <unistd.h>

static int start(int port) {
  // HELLO for the builder. No command protocol until exec of the regular init.
  const unsigned char hello[] = { 5,0,0,0, 70, 0,0,0,0, 'g','a','t','e',0 };
  if (write(port, hello, sizeof hello) != sizeof hello) return -1;
  struct { uint64_t us; unsigned char entropy[32], id[16]; } msg;
  size_t n = 0;
  while (n < sizeof msg) {
    ssize_t k = read(port, (char *)&msg + n, sizeof msg - n);
    if (k < 0 && errno == EINTR) continue;
    if (k <= 0) return -1;
    n += (size_t)k;
  }
  struct { int count, size; unsigned char data[32]; } pool = { 256, 32, {0} };
  memcpy(pool.data, msg.entropy, sizeof pool.data);
  int fd = open("/dev/urandom", O_WRONLY | O_CLOEXEC);
  if (fd < 0 || ioctl(fd, RNDADDENTROPY, &pool) || ioctl(fd, RNDRESEEDCRNG, 0) || close(fd)) return -1;
  explicit_bzero(&pool, sizeof pool);
  explicit_bzero(msg.entropy, sizeof msg.entropy);
  struct timeval tv = { msg.us / 1000000, msg.us % 1000000 };
  if (!msg.us || settimeofday(&tv, NULL)) return -1;
  static const char digits[] = "0123456789abcdef";
  char id[33];
  msg.id[6] = (msg.id[6] & 15) | 64;
  msg.id[8] = (msg.id[8] & 63) | 128;
  for (size_t i = 0; i < 16; i++) {
    id[2*i] = digits[msg.id[i] >> 4];
    id[2*i+1] = digits[msg.id[i] & 15];
  }
  id[32] = '\n';
  fd = open("/etc/machine-id", O_WRONLY | O_CREAT | O_EXCL, 0444);
  if (fd < 0 || write(fd, id, sizeof id) != sizeof id || close(fd)) return -1;
  if (unlink("/sbin/scuba-start")) return -1;
  return execl("/init", "/init", "--resume", (char *)NULL);
}

int main(void) {
  int port = -1;
  for (int i = 0; i < 200 && port < 0; i++) {
    port = open("/dev/vport0p1", O_RDWR | O_CLOEXEC);
    if (port < 0) usleep(10000);
  }
  if (port < 0) return 1;
  start(port);
  const unsigned char failed[] = { 0,0,0,0, 69, 0,0,0,0 };
  (void)!write(port, failed, sizeof failed);
  return 1;
}
