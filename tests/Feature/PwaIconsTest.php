<?php

namespace Tests\Feature;

use GdImage;
use Tests\TestCase;

class PwaIconsTest extends TestCase
{
    private const ROLES = ['client', 'driver'];

    private const PNG_ICONS = [
        'icon-192.png' => 192,
        'icon-512.png' => 512,
        'icon-maskable-512.png' => 512,
        'apple-touch-icon-180.png' => 180,
    ];

    public function test_pwa_app_names_are_configured_exactly(): void
    {
        $this->assertSame('Такси — Клиент', config('pwa.client.name'));
        $this->assertSame('Такси Клиент', config('pwa.client.short_name'));
        $this->assertSame('Такси — Водитель', config('pwa.driver.name'));
        $this->assertSame('Такси Водитель', config('pwa.driver.short_name'));
    }

    public function test_icon_sets_are_present_with_expected_dimensions_and_mime_types(): void
    {
        $finfo = new \finfo(FILEINFO_MIME_TYPE);

        foreach (self::ROLES as $role) {
            foreach (self::PNG_ICONS as $filename => $size) {
                $path = $this->iconPath($role, $filename);

                $this->assertFileExists($path);
                $this->assertGreaterThan(0, filesize($path));
                $this->assertSame('image/png', $finfo->file($path), $path);

                $info = getimagesize($path);
                $this->assertIsArray($info, $path);
                $this->assertSame(IMAGETYPE_PNG, $info[2], $path);
                $this->assertSame($size, $info[0], $path);
                $this->assertSame($size, $info[1], $path);

                $image = imagecreatefrompng($path);
                $this->assertInstanceOf(GdImage::class, $image, $path);
                $this->assertSame($size, imagesx($image), $path);
                $this->assertSame($size, imagesy($image), $path);
                imagedestroy($image);
            }

            $faviconPath = $this->iconPath($role, 'favicon.ico');
            $this->assertFileExists($faviconPath);
            $this->assertGreaterThan(0, filesize($faviconPath));
            $this->assertContains(
                $finfo->file($faviconPath),
                ['image/vnd.microsoft.icon', 'image/x-icon'],
                $faviconPath
            );

            $info = getimagesize($faviconPath);
            $this->assertIsArray($info, $faviconPath);
            $this->assertSame(IMAGETYPE_ICO, $info[2], $faviconPath);
            $this->assertSame(32, $info[0], $faviconPath);
            $this->assertSame(32, $info[1], $faviconPath);
        }
    }

    public function test_client_and_driver_icon_sets_are_distinct(): void
    {
        $filenames = array_merge(array_keys(self::PNG_ICONS), ['favicon.ico']);

        foreach ($filenames as $filename) {
            $clientHash = hash_file('sha256', $this->iconPath('client', $filename));
            $driverHash = hash_file('sha256', $this->iconPath('driver', $filename));

            $this->assertIsString($clientHash);
            $this->assertIsString($driverHash);
            $this->assertNotSame($clientHash, $driverHash, "Client and driver {$filename} must differ.");
        }
    }

    public function test_maskable_icons_keep_key_content_within_safe_zone(): void
    {
        foreach (self::ROLES as $role) {
            $path = $this->iconPath($role, 'icon-maskable-512.png');
            $image = imagecreatefrompng($path);
            $this->assertInstanceOf(GdImage::class, $image, $path);

            $size = imagesx($image);
            $this->assertSame(512, $size);
            $this->assertSame(512, imagesy($image));

            $backgroundColor = imagecolorat($image, 0, 0) & 0xFFFFFF;
            $safeRadius = 0.4 * $size;
            $contentInsideSafeZone = 0;
            $contentOutsideSafeZone = 0;
            $transparentPixels = 0;

            for ($y = 0; $y < $size; $y++) {
                for ($x = 0; $x < $size; $x++) {
                    $color = imagecolorat($image, $x, $y);
                    $alpha = ($color >> 24) & 0x7F;
                    if ($alpha !== 0) {
                        $transparentPixels++;
                    }

                    if (($color & 0xFFFFFF) === $backgroundColor) {
                        continue;
                    }

                    $dx = ($x + 0.5) - ($size / 2);
                    $dy = ($y + 0.5) - ($size / 2);
                    if (sqrt(($dx * $dx) + ($dy * $dy)) > $safeRadius) {
                        $contentOutsideSafeZone++;
                    } else {
                        $contentInsideSafeZone++;
                    }
                }
            }

            imagedestroy($image);

            $this->assertSame(0, $transparentPixels, "{$path} must be fully opaque.");
            $this->assertSame(0, $contentOutsideSafeZone, "{$path} must keep content inside the safe zone.");
            $this->assertGreaterThan(1000, $contentInsideSafeZone, "{$path} must contain visible icon content.");
        }
    }

    public function test_apple_touch_icons_are_opaque_square_pngs(): void
    {
        foreach (self::ROLES as $role) {
            $path = $this->iconPath($role, 'apple-touch-icon-180.png');
            $image = imagecreatefrompng($path);
            $this->assertInstanceOf(GdImage::class, $image, $path);

            $this->assertSame(180, imagesx($image));
            $this->assertSame(180, imagesy($image));

            $size = imagesx($image);
            $backgroundColor = imagecolorat($image, 0, 0) & 0xFFFFFF;
            $contentPixels = 0;
            $transparentPixels = 0;

            for ($y = 0; $y < $size; $y++) {
                for ($x = 0; $x < $size; $x++) {
                    $color = imagecolorat($image, $x, $y);
                    if ((($color >> 24) & 0x7F) !== 0) {
                        $transparentPixels++;
                    }
                    if (($color & 0xFFFFFF) !== $backgroundColor) {
                        $contentPixels++;
                    }
                }
            }

            imagedestroy($image);

            $this->assertSame(0, $transparentPixels, "{$path} must be fully opaque.");
            $this->assertGreaterThan(500, $contentPixels, "{$path} must contain visible icon content.");
        }
    }

    public function test_favicons_are_valid_32x32_ico_files(): void
    {
        foreach (self::ROLES as $role) {
            $path = $this->iconPath($role, 'favicon.ico');
            $data = file_get_contents($path);
            $this->assertIsString($data);

            $header = unpack('vreserved/vtype/vcount', substr($data, 0, 6));
            $this->assertSame(0, $header['reserved']);
            $this->assertSame(1, $header['type']);
            $this->assertGreaterThanOrEqual(1, $header['count']);

            $entry = unpack(
                'Cwidth/Cheight/Ccolors/Creserved/vplanes/vbitcount/Vbytes/Voffset',
                substr($data, 6, 16)
            );
            $this->assertSame(32, $entry['width']);
            $this->assertSame(32, $entry['height']);
            $this->assertSame(0, $entry['reserved']);
            $this->assertGreaterThanOrEqual(1, $entry['planes']);
            $this->assertGreaterThanOrEqual(24, $entry['bitcount']);
            $this->assertGreaterThan(0, $entry['bytes']);
            $this->assertLessThanOrEqual(strlen($data), $entry['offset'] + $entry['bytes']);

            $payload = substr($data, $entry['offset'], $entry['bytes']);
            $pngSignature = "\x89PNG\r\n\x1a\n";

            if (str_starts_with($payload, $pngSignature)) {
                $ihdr = unpack('Nwidth/Nheight', substr($payload, 16, 8));
                $this->assertSame(32, $ihdr['width']);
                $this->assertSame(32, $ihdr['height']);
            } else {
                $dib = unpack('Vsize/Vwidth/Vheight/vplanes/vbitcount', substr($payload, 0, 16));
                $this->assertSame(40, $dib['size']);
                $this->assertSame(32, $dib['width']);
                $this->assertSame(64, $dib['height']);
                $this->assertSame(1, $dib['planes']);
                $this->assertSame(32, $dib['bitcount']);
            }
        }
    }

    public function test_configured_icon_urls_resolve_to_public_files(): void
    {
        foreach (self::ROLES as $role) {
            $config = config("pwa.{$role}");
            $this->assertIsArray($config);

            $urls = array_column($config['icons'], 'src');
            $urls[] = $config['apple_touch_icon'];
            $urls[] = $config['favicon'];

            $expectedUrls = array_map(
                static fn (string $filename): string => "/icons/{$role}/{$filename}",
                array_merge(array_keys(self::PNG_ICONS), ['favicon.ico'])
            );

            $this->assertSame($expectedUrls, $urls);

            foreach ($urls as $url) {
                $this->assertStringStartsWith("/icons/{$role}/", $url);
                $this->assertFileExists(public_path(ltrim($url, '/')));
            }
        }
    }

    private function iconPath(string $role, string $filename): string
    {
        return public_path("icons/{$role}/{$filename}");
    }
}
