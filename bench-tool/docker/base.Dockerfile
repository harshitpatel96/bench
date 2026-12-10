# bench-sandbox:base, the default image for `sandbox: docker`.
# The harness binary and its config are mounted at run time, not installed here.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl git python3 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
