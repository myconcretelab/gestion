<?php
/**
 * Theme setup for the Naho block theme.
 *
 * @package Naho_Blocks
 */

require_once __DIR__ . '/blocks/plans.php';

add_action( 'wp_enqueue_scripts', static function () {
	wp_enqueue_style( 'naho-blocks', get_stylesheet_uri(), array(), wp_get_theme()->get( 'Version' ) );
} );

add_action( 'enqueue_block_editor_assets', static function () {
	wp_enqueue_style( 'naho-blocks-editor', get_stylesheet_uri(), array(), wp_get_theme()->get( 'Version' ) );
} );

add_action( 'after_setup_theme', static function () {
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'editor-styles' );
} );

add_action( 'wp_head', static function () {
	if ( ! is_page() ) {
		return;
	}
	$description = get_post_field( 'post_excerpt', get_queried_object_id() );
	if ( $description ) {
		echo '<meta name="description" content="' . esc_attr( $description ) . '">' . "\n";
	}
} );

add_action( 'template_redirect', static function () {
	$path = untrailingslashit( wp_parse_url( $_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH ) );
	if ( '/decouvrir' === $path || '/lesprit-naho' === $path ) {
		wp_safe_redirect( home_url( '/lesprit-naho' === $path ? '/le-logiciel/' : '/' ), 301 );
		exit;
	}
} );
