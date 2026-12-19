/*
 * FerroSpot replacement for ArduiPi_OLED's bcm2835.c (decision 28).
 *
 * MMDVM-Display drives an OLED through hallard's ArduiPi_OLED library, whose
 * copy of the bcm2835 library maps /dev/mem in bcm2835_init(), even when the
 * display is on I2C. That needs root (or --privileged) and doesn't work on a
 * Raspberry Pi 5 at all. FerroSpot runs as a non-root user with no
 * capabilities, so this file implements the same functions on top of the
 * kernel's i2c-dev interface only:
 *
 *   - I2C goes through the character device in FSP_I2C_DEVICE (default
 *     /dev/i2c-1, the I2C bus on the 40-pin header of every Raspberry Pi
 *     since the model B rev 2). The container gets it with --device and the
 *     host's i2c group.
 *   - GPIO is a no-op: the reset pin of the I2C OLED modules is not wired to
 *     the Pi, and writing GPIO 25 could disturb a modem hat.
 *   - SPI is not supported (FerroSpot only offers the I2C OLED types 3 and 6),
 *     so the SPI functions do nothing.
 *
 * Copyright (C) 2026 FerroSpot contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

#include "bcm2835.h"

#include <errno.h>
#include <fcntl.h>
#include <linux/i2c-dev.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>

static int i2c_fd = -1;
static struct timespec start_time;

static const char *i2c_device(void)
{
	const char *dev = getenv("FSP_I2C_DEVICE");
	return (dev != NULL && dev[0] != '\0') ? dev : "/dev/i2c-1";
}

int bcm2835_init(void)
{
	clock_gettime(CLOCK_MONOTONIC, &start_time);
	return 1;
}

int bcm2835_close(void)
{
	bcm2835_i2c_end();
	return 1;
}

void bcm2835_gpio_fsel(uint8_t pin, uint8_t mode)
{
	(void)pin;
	(void)mode;
}

void bcm2835_gpio_write(uint8_t pin, uint8_t on)
{
	(void)pin;
	(void)on;
}

/* Returns the file descriptor (> 0) or 0 on failure, like the original. */
int bcm2835_i2c_begin(void)
{
	const char *dev = i2c_device();

	bcm2835_i2c_end();
	i2c_fd = open(dev, O_RDWR | O_CLOEXEC);
	if (i2c_fd < 0) {
		fprintf(stderr, "OLED: cannot open %s: %s (pass the device to the container and add the host's i2c group)\n", dev,
			strerror(errno));
		i2c_fd = -1;
		return 0;
	}
	return i2c_fd;
}

void bcm2835_i2c_end(void)
{
	if (i2c_fd >= 0) {
		close(i2c_fd);
		i2c_fd = -1;
	}
}

int bcm2835_i2c_setSlaveAddress(uint8_t addr)
{
	if (i2c_fd < 0)
		return -1;
	if (ioctl(i2c_fd, I2C_SLAVE, (unsigned long)addr) < 0) {
		fprintf(stderr, "OLED: cannot select I2C address 0x%02x on %s: %s\n", addr, i2c_device(), strerror(errno));
		return -1;
	}
	return 0;
}

void bcm2835_i2c_set_baudrate(uint32_t baudrate)
{
	/* The bus speed is a device-tree setting (dtparam=i2c_arm_baudrate). */
	(void)baudrate;
}

/* One I2C write transaction: the control byte followed by the data. */
int bcm2835_i2c_write(const char *buf, uint32_t len)
{
	static int reported;
	ssize_t n;

	if (i2c_fd < 0)
		return BCM2835_I2C_REASON_ERROR_DATA;
	n = write(i2c_fd, buf, len);
	if (n == (ssize_t)len)
		return BCM2835_I2C_REASON_OK;
	/* The display writes many times a second: report the first failure only. */
	if (!reported) {
		reported = 1;
		fprintf(stderr, "OLED: I2C write failed on %s: %s\n", i2c_device(),
			n < 0 ? strerror(errno) : "short write");
	}
	return BCM2835_I2C_REASON_ERROR_NACK;
}

void bcm2835_spi_begin(uint8_t cs)
{
	(void)cs;
}

void bcm2835_spi_end(void)
{
}

void bcm2835_spi_setBitOrder(uint8_t order)
{
	(void)order;
}

void bcm2835_spi_setDataMode(uint8_t mode)
{
	(void)mode;
}

void bcm2835_spi_setClockDivider(uint16_t divider)
{
	(void)divider;
}

uint8_t bcm2835_spi_transfer(uint8_t value)
{
	(void)value;
	return 0;
}

void bcm2835_spi_writenb(char *buf, uint32_t len)
{
	(void)buf;
	(void)len;
}

void bcm2835_delay(unsigned int millis)
{
	bcm2835_delayMicroseconds((uint64_t)millis * 1000U);
}

void bcm2835_delayMicroseconds(uint64_t micros)
{
	struct timespec ts;

	ts.tv_sec = (time_t)(micros / 1000000U);
	ts.tv_nsec = (long)(micros % 1000000U) * 1000L;
	while (nanosleep(&ts, &ts) < 0 && errno == EINTR)
		;
}

unsigned int bcm2835_millis(void)
{
	struct timespec now;

	clock_gettime(CLOCK_MONOTONIC, &now);
	return (unsigned int)((now.tv_sec - start_time.tv_sec) * 1000 + (now.tv_nsec - start_time.tv_nsec) / 1000000);
}
