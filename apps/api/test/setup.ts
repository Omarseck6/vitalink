import { Logger } from '@nestjs/common';

// Unit tests exercise error paths on purpose: keep their output readable.
Logger.overrideLogger(false);
