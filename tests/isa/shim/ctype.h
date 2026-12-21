#pragma once
static inline int isdigit(int c) { return c >= 48 && c <= 57; }
static inline int isspace(int c) { return c == 32 || (c >= 9 && c <= 13); }
static inline int tolower(int c) { return c >= 65 && c <= 90 ? c + 32 : c; }
