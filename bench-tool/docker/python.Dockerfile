# bench-sandbox:python: bench-sandbox:base with Python 3.12, pip, and venv.
FROM bench-sandbox:base
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3.12 python3.12-venv python3-pip python-is-python3 \
 && rm -rf /var/lib/apt/lists/*
# The container is a scratch environment, so pip may install outside a venv.
ENV PIP_BREAK_SYSTEM_PACKAGES=1
