#!/bin/bash
set -e
scp index.html root@ehrlich.dev:/var/www/fourier.ehrlich.dev/index.html
scp -r src root@ehrlich.dev:/var/www/fourier.ehrlich.dev/src
echo "Deployed to fourier.ehrlich.dev"
