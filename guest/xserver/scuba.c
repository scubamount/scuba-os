/*
 * evdev input and a console-free OS layer for Xfbdev.
 * Upstream TinyX reads PS/2 mice and a Linux virtual terminal. This guest has neither:
 * it has one virtio keyboard and one virtio absolute pointer.
 * SPDX-License-Identifier: MIT
 */
#ifdef HAVE_CONFIG_H
#include <kdrive-config.h>
#endif
#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <sys/ioctl.h>
#include <unistd.h>
#include <X11/X.h>
#include <X11/Xproto.h>
#include <X11/keysym.h>
#include "inputstr.h"
#include "scrnintstr.h"
#include "kdrive.h"
#include "kkeymap.h"

static int inputType, absMax[2] = { 32767, 32767 }, absPos[2];
static unsigned long buttons;

/* The pointer reports EV_ABS. The keyboard does not. */
static int OpenEvdev(Bool pointer)
{
	char path[32];
	int i, fd;

	for (i = 0; i < 8; i++) {
		unsigned long types = 0;

		snprintf(path, sizeof path, "/dev/input/event%d", i);
		if ((fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC)) < 0)
			continue;
		if (ioctl(fd, EVIOCGBIT(0, sizeof types), &types) >= 0 && !!(types & (1UL << EV_ABS)) == !!pointer)
			return fd;
		close(fd);
	}
	ErrorF("scuba: no %s device\n", pointer ? "pointer" : "keyboard");
	return -1;
}

static void Pointer(unsigned long flags)
{
	ScreenPtr s = screenInfo.screens[0];

	KdEnqueueMouseEvent(kdMouseInfo, flags, (int)((long)absPos[0] * (s->width - 1) / absMax[0]), (int)((long)absPos[1] * (s->height - 1) / absMax[1]));
}

/* One batch for each wakeup. The server's own event queue holds 256 and drops the rest; it empties before the next wakeup. */
static void PointerRead(int fd, void *closure)
{
	struct input_event ev[64];
	static int wheel, dirty;
	int n, i;

	if ((n = read(fd, ev, sizeof ev)) > 0)
		for (i = 0; i < n / (int)sizeof ev[0]; i++) {
			struct input_event *e = &ev[i];

			if (e->type == EV_ABS && e->code <= ABS_Y) {
				absPos[e->code] = e->value;
				dirty = 1;
			} else if (e->type == EV_REL && e->code == REL_WHEEL) {
				wheel += e->value;
			} else if (e->type == EV_KEY) {
				unsigned long b = e->code == BTN_LEFT ? KD_BUTTON_1 : e->code == BTN_MIDDLE ? KD_BUTTON_2 : e->code == BTN_RIGHT ? KD_BUTTON_3 : 0;

				buttons = e->value ? buttons | b : buttons & ~b;
				dirty = 1;
			} else if (e->type == EV_SYN) {
				if (dirty)
					Pointer(buttons);
				for (; wheel; wheel += wheel > 0 ? -1 : 1) {
					Pointer(buttons | (wheel > 0 ? KD_BUTTON_4 : KD_BUTTON_5));
					Pointer(buttons);
				}
				dirty = 0;
			}
		}
}

static Bool PointerInit(void)
{
	int fd = OpenEvdev(TRUE), i;

	for (i = 0; fd >= 0 && i < 2; i++) {
		struct input_absinfo a;

		if (ioctl(fd, EVIOCGABS(i), &a) >= 0 && a.maximum > 0) {
			absMax[i] = a.maximum;
			absPos[i] = a.value;
		}
	}
	if (!inputType)
		inputType = KdAllocInputType();
	return fd >= 0 && KdRegisterFd(inputType, fd, PointerRead, 0);
}

static void InputFini(void)
{
	KdUnregisterFds(inputType, TRUE);
}

const KdMouseFuncs LinuxMouseFuncs = { PointerInit, InputFini };

/* US layout, indexed by evdev key code. X key code = evdev code + 8, as in other X servers. */
static const struct { unsigned char code; const char *plain, *shifted; } rows[] = {
	{ KEY_1, "1234567890-=", "!@#$%^&*()_+" },	/* gitleaks:allow, a keyboard row */
	{ KEY_Q, "qwertyuiop[]", "QWERTYUIOP{}" },
	{ KEY_A, "asdfghjkl;'`", "ASDFGHJKL:\"~" },
	{ KEY_BACKSLASH, "\\zxcvbnm,./", "|ZXCVBNM<>?" },
	{ KEY_SPACE, " ", " " },
	{ KEY_102ND, "<", ">" },
};
static const struct { unsigned char code; KeySym sym, shifted; } keys[] = {
	{ KEY_ESC, XK_Escape }, { KEY_BACKSPACE, XK_BackSpace }, { KEY_TAB, XK_Tab, XK_ISO_Left_Tab }, { KEY_ENTER, XK_Return },
	{ KEY_LEFTCTRL, XK_Control_L }, { KEY_RIGHTCTRL, XK_Control_R }, { KEY_LEFTSHIFT, XK_Shift_L }, { KEY_RIGHTSHIFT, XK_Shift_R },
	{ KEY_LEFTALT, XK_Alt_L }, { KEY_RIGHTALT, XK_Alt_R }, { KEY_LEFTMETA, XK_Super_L }, { KEY_RIGHTMETA, XK_Super_R }, { KEY_COMPOSE, XK_Menu },
	{ KEY_CAPSLOCK, XK_Caps_Lock }, { KEY_NUMLOCK, XK_Num_Lock }, { KEY_SCROLLLOCK, XK_Scroll_Lock }, { KEY_SYSRQ, XK_Print }, { KEY_PAUSE, XK_Pause },
	{ KEY_HOME, XK_Home }, { KEY_UP, XK_Up }, { KEY_PAGEUP, XK_Prior }, { KEY_LEFT, XK_Left }, { KEY_RIGHT, XK_Right }, { KEY_END, XK_End },
	{ KEY_DOWN, XK_Down }, { KEY_PAGEDOWN, XK_Next }, { KEY_INSERT, XK_Insert }, { KEY_DELETE, XK_Delete }, { KEY_F11, XK_F11 }, { KEY_F12, XK_F12 },
	{ KEY_KPASTERISK, XK_KP_Multiply }, { KEY_KPMINUS, XK_KP_Subtract }, { KEY_KPPLUS, XK_KP_Add }, { KEY_KPDOT, XK_KP_Decimal }, { KEY_KPENTER, XK_KP_Enter }, { KEY_KPSLASH, XK_KP_Divide },
	{ KEY_KP7, XK_KP_7 }, { KEY_KP8, XK_KP_8 }, { KEY_KP9, XK_KP_9 }, { KEY_KP4, XK_KP_4 }, { KEY_KP5, XK_KP_5 }, { KEY_KP6, XK_KP_6 }, { KEY_KP1, XK_KP_1 }, { KEY_KP2, XK_KP_2 }, { KEY_KP3, XK_KP_3 }, { KEY_KP0, XK_KP_0 },
};

static void SetKey(int code, KeySym plain, KeySym shifted)
{
	KeySym *k = kdKeymap + (code - kdMinScanCode) * KD_MAX_WIDTH;

	k[0] = plain;
	k[1] = shifted;
}

static void KeyboardLoad(void)
{
	unsigned i, j;

	kdMinScanCode = 0;
	kdMaxScanCode = 127;
	memset(kdKeymap, 0, sizeof(KeySym) * KD_MAX_LENGTH * KD_MAX_WIDTH);
	for (i = 0; i < sizeof rows / sizeof rows[0]; i++)
		for (j = 0; rows[i].plain[j]; j++)
			SetKey(rows[i].code + j, rows[i].plain[j], rows[i].shifted[j]);
	for (i = 0; i < 10; i++)
		SetKey(KEY_F1 + i, XK_F1 + i, NoSymbol);
	for (i = 0; i < sizeof keys / sizeof keys[0]; i++)
		SetKey(keys[i].code, keys[i].sym, keys[i].shifted);
}

static void KeyboardRead(int fd, void *closure)
{
	struct input_event ev[64];
	int n, i;

	if ((n = read(fd, ev, sizeof ev)) > 0)
		for (i = 0; i < n / (int)sizeof ev[0]; i++)
			if (ev[i].type == EV_KEY && ev[i].code <= 127)	/* value 2 is auto-repeat */
				KdEnqueueKeyboardEvent(ev[i].code, ev[i].value == 0);
}

static int KeyboardInit(void)
{
	int fd = OpenEvdev(FALSE);

	if (!inputType)
		inputType = KdAllocInputType();
	return fd >= 0 && KdRegisterFd(inputType, fd, KeyboardRead, 0);
}

static void KeyboardLeds(int leds) { }
static void KeyboardBell(int volume, int pitch, int duration) { }

const KdKeyboardFuncs LinuxKeyboardFuncs = { KeyboardLoad, KeyboardInit, KeyboardLeds, KeyboardBell, InputFini, 3 };

static int OsInit_(void)
{
	if (!kdMouseInfo)
		KdParseMouse("evdev,5,,3button");
	return 1;
}
static void OsNop(void) { }
static Bool OsSpecialKey(KeySym sym) { return FALSE; }

static const KdOsFuncs ScubaOs = { OsInit_, OsNop, OsSpecialKey, OsNop, OsNop, 0 };

void OsVendorInit(void)
{
	KdOsInit(&ScubaOs);
}
