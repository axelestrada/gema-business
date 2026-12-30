import { Modal } from '@heroui/react'

import type { Category, Change } from '@/bindings'
import { Button, Form, Input, TextArea, TextField, Label } from '@heroui/react'
import { useState } from 'react'
import { message } from '@/lib/ipc'
type Props = {
	save: (change: Change) => Promise<null>
	open: boolean
	onOpenChange: (open: boolean) => void
	category: Category | null
}

export const CategoryFormDialog = ({
	save,
	category,
	open,
	onOpenChange,
}: Props) => {
	const isEdit = Boolean(category)

	return (
		<Modal isOpen={open} onOpenChange={onOpenChange}>
			<Modal.Backdrop>
				<Modal.Container>
					<Modal.Dialog className="bg-background">
						<Modal.Header className="mb-4">
							<Modal.Heading>
								{isEdit ? 'Editar Categoría' : 'Nueva Categoría'}
							</Modal.Heading>
							<Modal.CloseTrigger />
						</Modal.Header>

						<CategoryForm
							category={category}
							save={save}
							close={() => onOpenChange(false)}
						/>
					</Modal.Dialog>
				</Modal.Container>
			</Modal.Backdrop>
		</Modal>
	)
}

function CategoryForm({
	category,
	save,
	close,
}: Pick<Props, 'category' | 'save'> & { close: () => void }) {
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	return (
		<Form
			className="w-full h-auto"
			onSubmit={async (event) => {
				event.preventDefault()
				if (pending) return
				const data = new FormData(event.currentTarget)
				const fields = {
					name: String(data.get('name') ?? ''),
					description: String(data.get('description') ?? '') || null,
				}
				setPending(true)
				try {
					await save(
						category
							? { Edit: { ...fields, id: category.id } }
							: { Create: fields },
					)
					close()
				} catch (cause) {
					setError(message(cause))
				} finally {
					setPending(false)
				}
			}}
		>
			<Modal.Body className="space-y-4 w-full">
				<TextField
					variant="secondary"
					isRequired
					defaultValue={category?.name ?? ''}
				>
					<Label>Nombre</Label>
					<Input variant="secondary" name="name" placeholder="Abarrotes" />
				</TextField>
				<TextField
					variant="secondary"
					defaultValue={category?.description ?? ''}
				>
					<Label>Descripcion</Label>
					<TextArea
						name="description"
						placeholder="Productos basicos de despensa"
						className="min-h-[60px]"
					/>
				</TextField>
				{error && (
					<p role="alert" className="text-danger">
						{error}
					</p>
				)}
				<div className="flex w-full justify-end gap-2">
					<Button variant="ghost" type="button" onPress={close}>
						Cancelar
					</Button>
					<Button variant="primary" type="submit" isPending={pending}>
						{category ? 'Actualizar' : 'Guardar'}
					</Button>
				</div>
			</Modal.Body>
		</Form>
	)
}
