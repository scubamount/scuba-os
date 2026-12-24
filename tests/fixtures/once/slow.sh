#!/bin/sh
: > out.txt
while read -r l; do grep -qxF "$l" out.txt || echo "$l" >> out.txt; done < in.txt
