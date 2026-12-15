#
# Copyright (C) 2026 eamonxg <eamonxiong@gmail.com>
# Licensed under the Apache License, Version 2.0.
#

include $(TOPDIR)/rules.mk

LUCI_TITLE:=A modern sidebar LuCI theme for OpenWrt, built with shadcn/ui design language.
LUCI_DEPENDS:=+luci-base +curl +jq +flock +luci-lib-nixio

PKG_VERSION:=0.6.3
PKG_RELEASE:=2026121202
PKG_LICENSE:=Apache-2.0

LUCI_MINIFY_CSS:=
CONFIG_LUCI_CSSTIDY:=

define ShadcnPrepareRpcPermissions
	chmod 0755 $(PKG_BUILD_DIR)/root/usr/libexec/rpcd/cpe.health \
		$(PKG_BUILD_DIR)/root/etc/init.d/cpe-health \
		$(PKG_BUILD_DIR)/root/etc/uci-defaults/32_cpe-health \
		$(PKG_BUILD_DIR)/root/usr/libexec/rpcd/shadcn.update \
		$(PKG_BUILD_DIR)/root/usr/libexec/rpcd/shadcn.nat \
		$(PKG_BUILD_DIR)/root/etc/uci-defaults/31_shadcn*-update
endef
Hooks/Prepare/Post += ShadcnPrepareRpcPermissions

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature

