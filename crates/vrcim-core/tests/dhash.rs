use image::{
    Rgba, RgbaImage,
    imageops::{self, FilterType},
};
use vrcim_core::image_pipeline::{
    DHASH_MAX_DISTANCE, dhash_bytes, dhash_distance, dhash_rgba, encode_png,
};

#[test]
fn dhash_matches_identical_resized_transparent_and_sprite_frame_zero() {
    let base = RgbaImage::from_fn(64, 64, |column, row| {
        let red = u8::try_from(255 - column * 3).unwrap();
        let green = u8::try_from(240 - column * 2 - row).unwrap();
        let blue = u8::try_from(row * 3).unwrap();
        Rgba([red, green, blue, 255])
    });
    let base_hash = dhash_rgba(&base).unwrap();
    assert_eq!(dhash_distance(base_hash, dhash_rgba(&base).unwrap()), 0);
    let resized = imageops::resize(&base, 24, 24, FilterType::Lanczos3);
    assert!(dhash_distance(base_hash, dhash_rgba(&resized).unwrap()) <= DHASH_MAX_DISTANCE);
    let with_alpha_rgb = |rgb: [u8; 3]| {
        RgbaImage::from_fn(64, 64, |column, row| {
            if row < 16 {
                Rgba([rgb[0], rgb[1], rgb[2], 0])
            } else {
                *base.get_pixel(column, row)
            }
        })
    };
    let left = dhash_rgba(&with_alpha_rgb([250, 12, 200])).unwrap();
    let right = dhash_rgba(&with_alpha_rgb([4, 245, 19])).unwrap();
    assert_eq!(dhash_distance(left, right), 0);
    let mut sheet = RgbaImage::from_pixel(64, 64, Rgba([10, 20, 30, 255]));
    let frame_zero = imageops::resize(&base, 32, 32, FilterType::Triangle);
    imageops::replace(&mut sheet, &frame_zero, 0, 0);
    let sheet_hash = dhash_bytes(&encode_png(&sheet).unwrap(), Some(4))
        .unwrap()
        .unwrap();
    let frame_hash = dhash_bytes(&encode_png(&frame_zero).unwrap(), None)
        .unwrap()
        .unwrap();
    assert!(dhash_distance(sheet_hash, frame_hash) <= DHASH_MAX_DISTANCE);
    let opposite = RgbaImage::from_fn(64, 64, |column, row| {
        let red = u8::try_from(column * 3).unwrap();
        let green = u8::try_from(column * 2 + row).unwrap();
        let blue = u8::try_from(255 - row * 3).unwrap();
        Rgba([red, green, blue, 255])
    });
    assert!(dhash_distance(base_hash, dhash_rgba(&opposite).unwrap()) > 10);
    let solid = RgbaImage::from_pixel(32, 32, Rgba([120, 120, 120, 255]));
    assert_eq!(dhash_rgba(&solid), None);
    assert_eq!(
        dhash_bytes(&encode_png(&solid).unwrap(), None).unwrap(),
        None
    );
    assert_eq!(dhash_rgba(&RgbaImage::new(0, 0)), None);
}
