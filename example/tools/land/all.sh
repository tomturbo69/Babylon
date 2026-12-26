#!/bin/bash
# Makes the whole country again: sh all.sh <python> . Needs numpy, scipy, shapely, pillow and mapbox_earcut, and node.
cd "$(dirname "$0")"; P=${1:-python}; A=../../Assets; W=$("$P" -c "from design import WORK; print(WORK)")
if [ "$2" != roads ]; then "$P" design.py && node erode.mjs "$W" 1241 || exit 1; fi
"$P" roads.py | grep -v ' km $' || exit 1
"$P" build.py $A roads & "$P" build.py $A ground lake & "$P" places.py $A & wait
"$P" build.py $A pictures & "$P" place.py $A & wait
