<?php
/**
 * Run from an installed WordPress site: wp eval-file /path/to/wordpress/install-content.php
 *
 * Imports the Naho block pages once and updates them only while their content still
 * matches the last import. Hand edits in Gutenberg are therefore preserved.
 */

if ( ! defined( 'ABSPATH' ) || ! class_exists( 'WP_CLI' ) ) {
	exit( 'Run this file with WP-CLI inside WordPress.' );
}

$content_dir = __DIR__ . '/naho-content';
$pages       = array(
	'accueil'      => array(
		'title'       => 'Accueil',
		'description' => 'Importez vos calendriers iCal et gérez les réservations, les options et les tâches de vos gîtes dans Naho.',
		'order'       => 0,
	),
	'le-logiciel'  => array(
		'title'       => 'Le logiciel',
		'description' => 'De la synchronisation iCal aux règlements et aux ménages, découvrez comment gérer chaque séjour avec Naho.',
		'order'       => 1,
	),
	'tarifs'       => array(
		'title'       => 'Tarifs',
		'description' => 'Comparez les forfaits Naho, les prix mensuels et annuels, les modules inclus et les quotas.',
		'order'       => 2,
	),
	'demo'         => array(
		'title'       => 'Démo',
		'description' => 'Essayez Naho avec des réservations et des contrats fictifs, sans créer de compte.',
		'order'       => 3,
	),
);

foreach ( $pages as $slug => $details ) {
	$source = file_get_contents( "$content_dir/$slug.html" );
	if ( false === $source ) {
		WP_CLI::error( "Missing content source: $slug" );
	}
	$existing = get_page_by_path( $slug, OBJECT, 'page' );
	if ( $existing ) {
		$previous_hash = get_post_meta( $existing->ID, '_naho_import_hash', true );
		if ( $previous_hash && $previous_hash !== hash( 'sha256', $existing->post_content ) ) {
			WP_CLI::warning( "Skipped $slug: edited in Gutenberg." );
			continue;
		}
	}
	$fields = array(
		'ID'           => $existing ? $existing->ID : 0,
		'post_type'    => 'page',
		'post_status'  => 'publish',
		'post_name'    => $slug,
		'post_title'   => $details['title'],
		'post_excerpt' => $details['description'],
		'post_content' => $source,
		'menu_order'   => $details['order'],
		'comment_status' => 'closed',
	);
	$page_id = wp_insert_post( wp_slash( $fields ), true );
	if ( is_wp_error( $page_id ) ) {
		WP_CLI::error( $page_id->get_error_message() );
	}
	update_post_meta( $page_id, '_naho_import_hash', hash( 'sha256', $source ) );
	WP_CLI::log( sprintf( '%s: %s (%d)', $existing ? 'Updated' : 'Created', $details['title'], $page_id ) );
	if ( 'accueil' === $slug ) {
		update_option( 'page_on_front', $page_id );
		update_option( 'show_on_front', 'page' );
	}
}

update_option( 'blogname', 'Naho' );
update_option( 'blogdescription', 'Gestion des réservations de gîtes et locations saisonnières.' );

$retired_page = get_page_by_path( 'lesprit-naho', OBJECT, 'page' );
if ( $retired_page && get_post_meta( $retired_page->ID, '_naho_import_hash', true ) ) {
	$result = wp_update_post( array( 'ID' => $retired_page->ID, 'post_status' => 'draft' ), true );
	if ( is_wp_error( $result ) ) {
		WP_CLI::error( $result->get_error_message() );
	}
	WP_CLI::log( 'L’esprit Naho: page retirée de la publication.' );
}

if ( ! get_theme_mod( 'custom_logo' ) ) {
	$logo_file = __DIR__ . '/naho-blocks/assets/naho-mark.png';
	$upload = wp_upload_bits( 'naho-mark.png', null, file_get_contents( $logo_file ) );
	if ( ! empty( $upload['error'] ) ) {
		WP_CLI::warning( 'Could not import the Naho logo: ' . $upload['error'] );
	} else {
		$attachment_id = wp_insert_attachment(
			array( 'post_title' => 'Logo Naho', 'post_mime_type' => 'image/png', 'post_status' => 'inherit' ),
			$upload['file']
		);
		require_once ABSPATH . 'wp-admin/includes/image.php';
		wp_update_attachment_metadata( $attachment_id, wp_generate_attachment_metadata( $attachment_id, $upload['file'] ) );
		set_theme_mod( 'custom_logo', $attachment_id );
		update_option( 'site_icon', $attachment_id );
		WP_CLI::log( 'Imported Naho logo.' );
	}
}

global $wp_rewrite;
if ( '/%postname%/' !== get_option( 'permalink_structure' ) ) {
	$wp_rewrite->set_permalink_structure( '/%postname%/' );
	$wp_rewrite->flush_rules();
}

WP_CLI::success( 'Naho pages are ready in Gutenberg.' );
