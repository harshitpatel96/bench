"""Standardized logging setup for the rate limiting module."""

import logging


def get_logger(name: str) -> logging.Logger:
    """Get a logger with the standard format.

    Usage:
        logger = get_logger(__name__)
        logger.info("message")
    """
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
        )
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
    return logger
